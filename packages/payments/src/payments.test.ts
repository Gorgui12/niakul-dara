import { Ledger } from "@nakul/ledger";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeProvider, type ProviderEvent, PaymentService, nextPaymentState } from "./index.js";

const NOW = Date.UTC(2026, 9, 10, 12, 0, 0);
const REF = "psp_ref_1";

let provider: FakeProvider;
let ledger: Ledger;
let service: PaymentService;
let seq = 0;

function startPayment(id = "pay_1", orderId = "order_1", amount = 100_000, ref = REF) {
  return service.initiate({
    paymentId: id,
    orderId,
    amount,
    currency: "XOF",
    providerReference: ref,
    now: NOW,
    ttlMinutes: 15,
  });
}

function send(partial: Partial<ProviderEvent> & Pick<ProviderEvent, "type">) {
  seq += 1;
  const event: ProviderEvent = {
    providerEventId: `evt_${seq}`,
    providerReference: REF,
    amount: 100_000,
    currency: "XOF",
    sequence: seq,
    occurredAt: new Date(NOW).toISOString(),
    ...partial,
  };
  const { body, signature } = provider.signedWebhook(event);
  return { event, outcome: service.handleWebhook(body, signature), body, signature };
}

beforeEach(() => {
  provider = new FakeProvider("secret");
  ledger = new Ledger();
  service = new PaymentService(ledger, provider);
  seq = 0;
});

describe("machine à états de paiement", () => {
  it("transitions autorisées et interdites", () => {
    expect(nextPaymentState("PENDING", "SUCCEED")).toBe("SUCCEEDED");
    expect(nextPaymentState("EXPIRED", "SUCCEED")).toBe("SUCCEEDED");
    expect(nextPaymentState("FAILED", "SUCCEED")).toBeNull();
    expect(nextPaymentState("REFUNDED", "REFUND_PARTIAL")).toBeNull();
    expect(nextPaymentState("PENDING", "REFUND_FULL")).toBeNull();
  });
});

describe("webhooks — sécurité et idempotence", () => {
  it("rejette une signature invalide sans aucun effet", () => {
    startPayment();
    const { event } = send({ type: "payment.succeeded" });
    const forged = service.handleWebhook(JSON.stringify({ ...event, providerEventId: "evt_forged" }), "mauvaise-signature");
    expect(forged).toEqual({ status: "REJECTED", code: "INVALID_SIGNATURE" });
    expect(service.handleWebhook("{}", undefined)).toEqual({ status: "REJECTED", code: "INVALID_SIGNATURE" });
    expect(ledger.list()).toHaveLength(1); // seul le succès légitime
  });

  it("rejette un événement mal formé même correctement signé", () => {
    const incomplete = JSON.stringify({ hello: "world" });
    expect(service.handleWebhook(incomplete, provider.signRaw(incomplete))).toEqual({
      status: "REJECTED",
      code: "MALFORMED_EVENT",
    });
    const notJson = "pas du json";
    expect(service.handleWebhook(notJson, provider.signRaw(notJson))).toEqual({
      status: "REJECTED",
      code: "MALFORMED_EVENT",
    });
  });

  it("un webhook reçu deux fois ne crée qu'une écriture et un seul changement d'état", () => {
    startPayment();
    const first = send({ type: "payment.succeeded" });
    const again = service.handleWebhook(first.body, first.signature);
    expect(first.outcome.status).toBe("APPLIED");
    expect(again).toEqual({ status: "DUPLICATE" });
    expect(ledger.list()).toHaveLength(1);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(100_000);
  });

  it("deux événements de succès différents pour le même paiement ne comptabilisent qu'une fois", () => {
    startPayment();
    send({ type: "payment.succeeded" });
    const second = send({ type: "payment.succeeded" });
    expect(second.outcome).toMatchObject({ status: "IGNORED" });
    expect(ledger.list()).toHaveLength(1);
  });

  it("signale une référence inconnue", () => {
    const { outcome } = send({ type: "payment.succeeded", providerReference: "inconnue" });
    expect(outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "UNKNOWN_PAYMENT" } });
    expect(ledger.list()).toHaveLength(0);
  });
});

describe("succès de paiement", () => {
  it("confirme, comptabilise et émet l'effet PAYMENT_CONFIRMED", () => {
    startPayment();
    const { outcome } = send({ type: "payment.succeeded" });
    expect(outcome).toEqual({
      status: "APPLIED",
      effects: [{ type: "PAYMENT_CONFIRMED", orderId: "order_1", paymentId: "pay_1", providerReference: REF }],
    });
    expect(service.get("pay_1")?.status).toBe("SUCCEEDED");
    expect(ledger.balance("PSP_CLEARING")).toBe(100_000);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(100_000);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("un montant erroné n'est PAS confirmé : anomalie, aucune écriture", () => {
    startPayment();
    const { outcome } = send({ type: "payment.succeeded", amount: 99_000 });
    expect(outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "AMOUNT_MISMATCH" } });
    expect(service.get("pay_1")?.status).toBe("PENDING");
    expect(ledger.list()).toHaveLength(0);
  });

  it("une devise erronée n'est pas confirmée", () => {
    startPayment();
    const { outcome } = send({ type: "payment.succeeded", currency: "EUR" });
    expect(outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "CURRENCY_MISMATCH" } });
    expect(ledger.list()).toHaveLength(0);
  });

  it("un échec marque le paiement FAILED sans écriture", () => {
    startPayment();
    const { outcome } = send({ type: "payment.failed" });
    expect(outcome).toMatchObject({ status: "APPLIED", effects: [{ type: "PAYMENT_FAILED" }] });
    expect(service.get("pay_1")?.status).toBe("FAILED");
    expect(ledger.list()).toHaveLength(0);
  });
});

describe("événements en désordre", () => {
  it("un remboursement reçu avant le succès est différé puis rejoué dans l'ordre", () => {
    startPayment();
    const early = send({ type: "payment.refunded", amount: 30_000, sequence: 2 });
    expect(early.outcome).toEqual({ status: "DEFERRED" });
    expect(ledger.list()).toHaveLength(0);

    const success = send({ type: "payment.succeeded", sequence: 1 });
    expect(success.outcome).toMatchObject({
      status: "APPLIED",
      effects: [{ type: "PAYMENT_CONFIRMED" }, { type: "REFUND_RECORDED", amount: 30_000 }],
    });
    const p = service.get("pay_1")!;
    expect(p.status).toBe("PARTIALLY_REFUNDED");
    expect(p.refundedAmount).toBe(30_000);
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(70_000);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("un échec périmé (séquence antérieure au succès) est ignoré", () => {
    startPayment();
    send({ type: "payment.succeeded", sequence: 5 });
    const stale = send({ type: "payment.failed", sequence: 3 });
    expect(stale.outcome).toMatchObject({ status: "IGNORED" });
    expect(service.get("pay_1")?.status).toBe("SUCCEEDED");
  });

  it("un échec postérieur à un succès est une anomalie de conflit, sans changement d'état", () => {
    startPayment();
    send({ type: "payment.succeeded", sequence: 5 });
    const conflict = send({ type: "payment.failed", sequence: 9 });
    expect(conflict.outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "CONFLICTING_EVENT" } });
    expect(service.get("pay_1")?.status).toBe("SUCCEEDED");
  });
});

describe("expiration avec vérification active", () => {
  it("n'expire pas avant l'échéance", async () => {
    startPayment();
    const out = await service.expireIfDue("pay_1", NOW + 5 * 60_000);
    expect(out).toMatchObject({ status: "IGNORED" });
    expect(service.get("pay_1")?.status).toBe("PENDING");
  });

  it("expire si le prestataire confirme que rien n'a été payé", async () => {
    startPayment();
    const out = await service.expireIfDue("pay_1", NOW + 16 * 60_000);
    expect(out).toMatchObject({ status: "APPLIED", effects: [{ type: "PAYMENT_EXPIRED" }] });
    expect(service.get("pay_1")?.status).toBe("EXPIRED");
  });

  it("confirme au lieu d'expirer si le prestataire a en fait encaissé (webhook perdu)", async () => {
    startPayment();
    provider.setStatus(REF, { state: "SUCCEEDED", amount: 100_000, currency: "XOF" });
    const out = await service.expireIfDue("pay_1", NOW + 16 * 60_000);
    expect(out).toMatchObject({ status: "APPLIED", effects: [{ type: "PAYMENT_CONFIRMED" }] });
    expect(service.get("pay_1")?.status).toBe("SUCCEEDED");
    expect(ledger.balance("PSP_CLEARING")).toBe(100_000);

    // Le vrai webhook arrive plus tard : aucune double comptabilisation.
    const late = send({ type: "payment.succeeded" });
    expect(late.outcome).toMatchObject({ status: "IGNORED" });
    expect(ledger.list()).toHaveLength(1);
  });

  it("succès tardif après expiration : argent comptabilisé ET anomalie ouverte pour décision humaine", async () => {
    startPayment();
    await service.expireIfDue("pay_1", NOW + 16 * 60_000);
    const late = send({ type: "payment.succeeded" });
    expect(late.outcome).toMatchObject({ status: "APPLIED" });
    expect(service.get("pay_1")?.status).toBe("SUCCEEDED");
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(100_000);
    expect(service.anomalies().map((a) => a.kind)).toContain("LATE_SUCCESS_AFTER_EXPIRY");
  });
});

describe("remboursements et contestations", () => {
  it("remboursement partiel puis complet : états, ledger équilibré, fonds en attente à zéro", () => {
    startPayment();
    send({ type: "payment.succeeded" });
    send({ type: "payment.refunded", amount: 40_000 });
    expect(service.get("pay_1")?.status).toBe("PARTIALLY_REFUNDED");
    send({ type: "payment.refunded", amount: 60_000 });
    expect(service.get("pay_1")?.status).toBe("REFUNDED");
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(0);
    expect(ledger.balance("PSP_CLEARING")).toBe(0);
    expect(ledger.isBalanced()).toBe(true);
  });

  it("refuse de rembourser plus que le paiement", () => {
    startPayment();
    send({ type: "payment.succeeded" });
    send({ type: "payment.refunded", amount: 80_000 });
    const over = send({ type: "payment.refunded", amount: 30_000 });
    expect(over.outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "REFUND_EXCEEDS_PAYMENT" } });
    expect(service.get("pay_1")?.refundedAmount).toBe(80_000);
  });

  it("remboursement après répartition des fonds : anomalie, aucune écriture automatique", () => {
    startPayment();
    send({ type: "payment.succeeded" });
    // Livraison confirmée : les fonds en attente sont répartis (vendeur + commission).
    ledger.post({
      idempotencyKey: "delivered_order_1",
      currency: "XOF",
      description: "Livraison confirmée",
      postings: [
        { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: 100_000, ownerId: "order_1" },
        { account: "SELLER_PENDING", side: "CREDIT", amount: 90_000, ownerId: "seller_1" },
        { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: 10_000 },
      ],
    });
    const before = ledger.list().length;
    const refund = send({ type: "payment.refunded", amount: 100_000 });
    expect(refund.outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "REFUND_AFTER_RELEASE" } });
    expect(ledger.list()).toHaveLength(before);
  });

  it("une contestation passe le paiement en DISPUTED sans écriture, et ouvre une anomalie", () => {
    startPayment();
    send({ type: "payment.succeeded" });
    const before = ledger.list().length;
    const d = send({ type: "payment.disputed" });
    expect(d.outcome).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DISPUTE_OPENED" } });
    expect(service.get("pay_1")?.status).toBe("DISPUTED");
    expect(ledger.list()).toHaveLength(before);
  });
});

describe("initiation", () => {
  it("est idempotente et refuse un montant invalide ou une référence réutilisée", () => {
    const a = startPayment();
    const b = startPayment();
    expect(b).toBe(a);
    expect(() => startPayment("pay_2", "order_2", 0, "ref_2")).toThrow(RangeError);
    expect(() => startPayment("pay_3", "order_3", 1000, REF)).toThrow(/déjà utilisée/);
  });
});

describe("hydratation du cache depuis une source durable", () => {
  it("restaure le paiement et réindexe sa référence prestataire", () => {
    const source = startPayment();
    const cache = new PaymentService(new Ledger(), new FakeProvider("secret"));
    cache.restore({ ...source, status: "SUCCEEDED", capturedAmount: source.amount });
    expect(cache.get("pay_1")?.status).toBe("SUCCEEDED");
    expect(cache.findByOrderId("order_1")?.id).toBe("pay_1");

    cache.restore({ ...source, providerReference: "psp_ref_2", status: "SUCCEEDED" });
    expect(cache.get("pay_1")?.providerReference).toBe("psp_ref_2");
    expect(() => cache.initiate({ paymentId: "pay_2", orderId: "order_2", amount: 1000, currency: "XOF", providerReference: REF, now: NOW, ttlMinutes: 15 })).not.toThrow();
  });

  it("refuse une référence déjà détenue par un autre paiement", () => {
    const cache = new PaymentService(new Ledger(), new FakeProvider("secret"));
    const first = startPayment("pay_a", "order_a", 100_000, "ref_a");
    const second = startPayment("pay_b", "order_b", 100_000, "ref_b");
    cache.restore(first);
    expect(() => cache.restore({ ...second, providerReference: "ref_a" })).toThrow(/déjà utilisée/);
  });
});
