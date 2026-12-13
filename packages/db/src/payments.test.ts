import { PGlite } from "@electric-sql/pglite";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService, type ProviderEvent } from "@nakul/payments";
import { beforeEach, describe, expect, it } from "vitest";
import { PgLedger, PgPaymentService, migrate } from "./index.js";

let db: PGlite;
beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
});

function event(over: Partial<ProviderEvent> = {}): ProviderEvent {
  return {
    providerEventId: "evt-1",
    type: "payment.succeeded",
    providerReference: "ref-1",
    amount: 50_000,
    currency: "XOF",
    sequence: 1,
    occurredAt: "2026-12-13T10:00:00.000Z",
    ...over,
  };
}

describe("PgPaymentService : machine à états et ledger transactionnels", () => {
  it("initie une fois, capture une fois, rejeu sans second effet", async () => {
    const provider = new FakeProvider();
    const svc = new PgPaymentService(db, new PgLedger(db), provider);
    const input = { paymentId: "p1", orderId: "o1", amount: 50_000, currency: "XOF", providerReference: "ref-1", now: 1_000_000, ttlMinutes: 10 };
    const created = await svc.initiate(input);
    expect(created.status).toBe("PENDING");
    expect((await svc.initiate(input)).id).toBe("p1");
    expect(await svc.list()).toHaveLength(1);

    const { body, signature } = provider.signedWebhook(event());
    const first = await svc.handleWebhook(body, signature);
    expect(first.status).toBe("APPLIED");
    const duplicate = await svc.handleWebhook(body, signature);
    expect(duplicate).toEqual({ status: "DUPLICATE" });

    const payment = await svc.get("p1");
    expect(payment?.status).toBe("SUCCEEDED");
    expect(payment?.capturedAmount).toBe(50_000);
    expect(await svc.ledger.balance("CUSTOMER_FUNDS_HELD", "o1", "XOF")).toBe(50_000);
  });

  it("remboursement arrivé avant le succès : différé puis rejoué une seule fois", async () => {
    const provider = new FakeProvider();
    const svc = new PgPaymentService(db, new PgLedger(db), provider);
    await svc.initiate({ paymentId: "p2", orderId: "o2", amount: 30_000, currency: "XOF", providerReference: "ref-2", now: 1_000_000, ttlMinutes: 10 });

    const refund = provider.signedWebhook(event({ providerEventId: "r-1", type: "payment.refunded", providerReference: "ref-2", amount: 30_000, sequence: 1 }));
    expect(await svc.handleWebhook(refund.body, refund.signature)).toEqual({ status: "DEFERRED" });

    const success = provider.signedWebhook(event({ providerEventId: "s-1", providerReference: "ref-2", amount: 30_000, sequence: 2 }));
    const outcome = await svc.handleWebhook(success.body, success.signature);
    expect(outcome.status).toBe("APPLIED");
    if (outcome.status === "APPLIED") {
      expect(outcome.effects.map((e) => e.type)).toEqual(["PAYMENT_CONFIRMED", "REFUND_RECORDED"]);
    }
    const payment = await svc.get("p2");
    expect(payment?.status).toBe("REFUNDED");
    expect(payment?.refundedAmount).toBe(30_000);
    expect(await svc.ledger.balance("CUSTOMER_FUNDS_HELD", "o2", "XOF")).toBe(0);
  });

  it("montant incohérent : anomalie, jamais de capture", async () => {
    const provider = new FakeProvider();
    const svc = new PgPaymentService(db, new PgLedger(db), provider);
    await svc.initiate({ paymentId: "p3", orderId: "o3", amount: 50_000, currency: "XOF", providerReference: "ref-3", now: 1_000_000, ttlMinutes: 10 });
    const bad = provider.signedWebhook(event({ providerEventId: "bad-1", providerReference: "ref-3", amount: 40_000 }));
    const outcome = await svc.handleWebhook(bad.body, bad.signature);
    expect(outcome.status).toBe("ANOMALY");
    if (outcome.status === "ANOMALY") expect(outcome.anomaly.kind).toBe("AMOUNT_MISMATCH");
    expect((await svc.get("p3"))?.status).toBe("PENDING");
    expect(await svc.ledger.balance("CUSTOMER_FUNDS_HELD", "o3", "XOF")).toBe(0);
    expect((await svc.anomalies()).map((a) => a.kind)).toEqual(["AMOUNT_MISMATCH"]);
  });

  it("parité avec le service en mémoire : mêmes statuts et mêmes soldes", async () => {
    const provider = new FakeProvider();
    const pgSvc = new PgPaymentService(db, new PgLedger(db), provider);
    const memLedger = new Ledger();
    const memSvc = new PaymentService(memLedger, provider);

    const input = { paymentId: "p4", orderId: "o4", amount: 75_000, currency: "XOF", providerReference: "ref-4", now: 1_000_000, ttlMinutes: 10 };
    await pgSvc.initiate(input);
    memSvc.initiate(input);

    const events = [
      event({ providerEventId: "p4-1", providerReference: "ref-4", amount: 75_000, sequence: 1 }),
      event({ providerEventId: "p4-2", type: "payment.refunded", providerReference: "ref-4", amount: 25_000, sequence: 2 }),
    ];
    for (const e of events) {
      const { body, signature } = provider.signedWebhook(e);
      await pgSvc.handleWebhook(body, signature);
      memSvc.handleWebhook(body, signature);
    }

    const pg = await pgSvc.get("p4");
    const mem = memSvc.get("p4");
    expect(pg?.status).toBe(mem?.status);
    expect(pg?.capturedAmount).toBe(mem?.capturedAmount);
    expect(pg?.refundedAmount).toBe(mem?.refundedAmount);
    expect(await pgSvc.ledger.balance("CUSTOMER_FUNDS_HELD", "o4", "XOF")).toBe(memLedger.balance("CUSTOMER_FUNDS_HELD", "o4", "XOF"));
    expect(await pgSvc.ledger.balance("PSP_CLEARING", undefined, "XOF")).toBe(memLedger.balance("PSP_CLEARING", undefined, "XOF"));
  });
});
