import { transition, type SellerOrderState } from "@nakul/domain";
import { Ledger, splitCommission } from "@nakul/ledger";
import { describe, expect, it } from "vitest";
import { FakeProvider, PaymentService, type Effect } from "./index.js";

/**
 * Parcours bout en bout (logique pure) : webhook signé → paiement confirmé → écritures du ledger →
 * sous-commande vendeur CREATED → PAID, puis livraison et libération des fonds.
 */
describe("intégration : paiement → ledger → commande", () => {
  const NOW = Date.UTC(2026, 9, 10, 12, 0, 0);

  function applyEffects(effects: readonly Effect[], state: SellerOrderState): SellerOrderState {
    let current = state;
    for (const effect of effects) {
      if (effect.type === "PAYMENT_CONFIRMED") {
        const r = transition({
          from: current,
          event: "PAYMENT_CONFIRMED",
          actor: "SYSTEM",
          proofs: ["PROVIDER_REFERENCE"],
        });
        if (!r.ok) throw new Error(r.message);
        current = r.to;
      }
    }
    return current;
  }

  it("la confirmation de paiement fait passer la commande à PAID, une seule fois, même si le webhook est rejoué", () => {
    const provider = new FakeProvider("secret");
    const ledger = new Ledger();
    const service = new PaymentService(ledger, provider);
    service.initiate({
      paymentId: "pay_1",
      orderId: "order_1",
      amount: 100_000,
      currency: "XOF",
      providerReference: "ref_1",
      now: NOW,
      ttlMinutes: 15,
    });

    const { body, signature } = provider.signedWebhook({
      providerEventId: "evt_1",
      type: "payment.succeeded",
      providerReference: "ref_1",
      amount: 100_000,
      currency: "XOF",
      sequence: 1,
      occurredAt: new Date(NOW).toISOString(),
    });

    let orderState: SellerOrderState = "CREATED";
    for (let attempt = 0; attempt < 3; attempt++) {
      const outcome = service.handleWebhook(body, signature);
      if (outcome.status === "APPLIED") orderState = applyEffects(outcome.effects, orderState);
    }
    expect(orderState).toBe("PAID");
    expect(ledger.list()).toHaveLength(1);

    // Livraison confirmée puis fin du délai de rétractation : le vendeur est crédité, commission prélevée.
    const { commission, sellerShare } = splitCommission(100_000, 1000);
    ledger.post({
      idempotencyKey: "delivered_order_1",
      currency: "XOF",
      description: "Livraison confirmée",
      reference: "order_1",
      postings: [
        { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: 100_000, ownerId: "order_1" },
        { account: "SELLER_PENDING", side: "CREDIT", amount: sellerShare, ownerId: "seller_1" },
        { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: commission },
      ],
    });
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(0);
    expect(ledger.balance("SELLER_PENDING", "seller_1")).toBe(90_000);
    expect(ledger.balance("PLATFORM_COMMISSION")).toBe(10_000);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("un paiement au montant erroné ne fait JAMAIS passer la commande à PAID", () => {
    const provider = new FakeProvider("secret");
    const service = new PaymentService(new Ledger(), provider);
    service.initiate({
      paymentId: "pay_1",
      orderId: "order_1",
      amount: 100_000,
      currency: "XOF",
      providerReference: "ref_1",
      now: NOW,
      ttlMinutes: 15,
    });
    const { body, signature } = provider.signedWebhook({
      providerEventId: "evt_1",
      type: "payment.succeeded",
      providerReference: "ref_1",
      amount: 1_000,
      currency: "XOF",
      sequence: 1,
      occurredAt: new Date(NOW).toISOString(),
    });
    const outcome = service.handleWebhook(body, signature);
    expect(outcome.status).toBe("ANOMALY");
    const state = outcome.status === "APPLIED" ? applyEffects(outcome.effects, "CREATED") : "CREATED";
    expect(state).toBe("CREATED");
  });
});
