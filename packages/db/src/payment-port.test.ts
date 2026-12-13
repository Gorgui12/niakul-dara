import { PGlite } from "@electric-sql/pglite";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, MemoryPaymentPort, PaymentService, type PaymentPort, type ProviderEvent } from "@nakul/payments";
import { beforeEach, describe, expect, it } from "vitest";
import { PgLedger, PgPaymentPort, PgPaymentService, migrate } from "./index.js";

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
    amount: 75_000,
    currency: "XOF",
    sequence: 1,
    occurredAt: "2026-12-13T10:00:00.000Z",
    ...over,
  };
}

const initiate = { paymentId: "p1", orderId: "o1", amount: 75_000, currency: "XOF", providerReference: "ref-1", now: 1_000_000, ttlMinutes: 10 };

async function scenario(port: PaymentPort, provider: FakeProvider) {
  await port.initiate(initiate);
  expect((await port.initiate(initiate)).id).toBe("p1");

  const events = [
    event({ providerEventId: "e1", providerReference: "ref-1", amount: 75_000, sequence: 1 }),
    event({ providerEventId: "e2", type: "payment.refunded", providerReference: "ref-1", amount: 25_000, sequence: 2 }),
  ];
  const effects: string[] = [];
  for (const e of events) {
    const { body, signature } = provider.signedWebhook(e);
    const outcome = await port.handleWebhook(body, signature);
    if (outcome.status === "APPLIED") effects.push(...outcome.effects.map((x) => x.type));
  }

  const payment = await port.get("p1");
  return {
    effects,
    status: payment?.status,
    captured: payment?.capturedAmount,
    refunded: payment?.refundedAmount,
    held: await port.ledger.balance("CUSTOMER_FUNDS_HELD", "o1", "XOF"),
    clearing: await port.ledger.balance("PSP_CLEARING", undefined, "XOF"),
    balanced: await port.ledger.isBalanced(),
    transactions: (await port.ledger.list()).length,
    anomalies: (await port.anomalies()).length,
  };
}

describe("PaymentPort : parité mémoire ↔ PostgreSQL", () => {
  it("mêmes statuts, effets et soldes à travers le port", async () => {
    const provider = new FakeProvider();
    const mem = new MemoryPaymentPort(new PaymentService(new Ledger(), provider));
    const pg = new PgPaymentPort(new PgPaymentService(db, new PgLedger(db), provider));

    const memOutcome = await scenario(mem, provider);
    const pgOutcome = await scenario(pg, provider);
    expect(pgOutcome).toEqual(memOutcome);

    expect(memOutcome.effects).toEqual(["PAYMENT_CONFIRMED", "REFUND_RECORDED"]);
    expect(memOutcome.status).not.toBe("PENDING");
    expect(memOutcome.captured).toBe(75_000);
    expect(memOutcome.refunded).toBe(25_000);
    expect(memOutcome.held).toBe(50_000);
    expect(memOutcome.clearing).toBe(50_000);
    expect(memOutcome.transactions).toBe(2);
    expect(memOutcome.anomalies).toBe(0);
  });
});
