import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { describe, expect, it } from "vitest";
import { PayoutGate, RefundRegistry, ReturnService, releaseFunds } from "./index.js";

describe("intégration : capture → livraison → retour → remboursement prestataire", () => {
  it("après remboursement confirmé, tous les soldes de la commande sont à zéro et le ledger équilibré", () => {
    const NOW = Date.UTC(2026, 9, 10, 12);
    const provider = new FakeProvider("secret");
    const ledger = new Ledger();
    const payments = new PaymentService(ledger, provider);
    payments.initiate({ paymentId: "pay_1", orderId: "o1", amount: 100_000, currency: "XOF", providerReference: "ref_1", now: NOW, ttlMinutes: 15 });
    const ev = (id: string, type: "payment.succeeded" | "payment.refunded", amount: number, sequence: number) =>
      provider.signedWebhook({ providerEventId: id, type, providerReference: "ref_1", amount, currency: "XOF", sequence, occurredAt: new Date(NOW).toISOString() });

    const cap = ev("e1", "payment.succeeded", 100_000, 1);
    expect(payments.handleWebhook(cap.body, cap.signature).status).toBe("APPLIED");

    ledger.post({
      idempotencyKey: "deliv", currency: "XOF", description: "livraison", reference: "o1",
      postings: [
        { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: 100_000, ownerId: "o1" },
        { account: "SELLER_PENDING", side: "CREDIT", amount: 90_000, ownerId: "s1" },
        { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: 10_000 },
      ],
    });

    const gate = new PayoutGate();
    const settlement = { orderId: "o1", sellerId: "s1", currency: "XOF", grossMinor: 100_000, commissionMinor: 10_000 };
    const returns = new ReturnService(ledger, gate, new RefundRegistry(), (id) => (id === "o1" ? settlement : undefined),
      { returnWindowMs: 7 * 86_400_000, inspectionWindowMs: 86_400_000, escalationWindowMs: 86_400_000 }, () => NOW);

    returns.request({ returnId: "r1", orderId: "o1", deliveredAt: NOW, reason: "Défaut", refundableMinor: 100_000 }, "CUSTOMER");
    expect(releaseFunds(ledger, gate, { orderId: "o1", sellerId: "s1", amountMinor: 90_000, currency: "XOF" })).toMatchObject({ released: false });
    returns.decide("r1", "SELLER", true);
    returns.markShipped("r1", "SYSTEM");
    returns.markReceived("r1", "SYSTEM");
    returns.inspect("r1", "SELLER", { kind: "FULL" });
    const started = returns.startRefund("r1");
    expect(started).toMatchObject({ ok: true, amountMinor: 100_000 });

    const refund = ev("e2", "payment.refunded", 100_000, 2);
    const outcome = payments.handleWebhook(refund.body, refund.signature);
    expect(outcome.status).toBe("APPLIED");
    returns.confirmRefunded("r1");

    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(0);
    expect(ledger.balance("SELLER_PENDING", "s1")).toBe(0);
    expect(ledger.balance("SELLER_AVAILABLE", "s1")).toBe(0);
    expect(ledger.balance("PLATFORM_COMMISSION")).toBe(0);
    expect(ledger.balance("PSP_CLEARING")).toBe(0);
    expect(ledger.isBalanced()).toBe(true);
    expect(payments.anomalies()).toHaveLength(0);
    expect(gate.canRelease("o1")).toBe(true);
  });
});
