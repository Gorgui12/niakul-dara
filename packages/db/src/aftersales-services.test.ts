import { PGlite } from "@electric-sql/pglite";
import type { CarrierProvider } from "@nakul/fulfillment";
import { FakeProvider } from "@nakul/payments";
import { beforeEach, describe, expect, it } from "vitest";
import { createPostgresServices, migrate, type PostgresServicesInput } from "./index.js";

const carrier: CarrierProvider = {
  id: "test-carrier",
  createShipment: async () => ({ trackingNumber: "track-1" }),
  verifyAndParse: () => {
    throw new Error("non utilisé");
  },
  fetchTracking: async () => [],
};

let db: PGlite;
let now: number;

function build(): ReturnType<typeof createPostgresServices> {
  const input: PostgresServicesInput = {
    db,
    provider: new FakeProvider(),
    carrier,
    now: () => now,
    returns: { returnWindowMs: 1_000_000, inspectionWindowMs: 1_000, escalationWindowMs: 1_000 },
    disputes: { appealWindowMs: 1_000, ceilingMinor: { AGENT: 100_000, SENIOR: 200_000 }, fourEyesMinor: 50_000 },
    ops: { slaMs: { P1: 4 * 3_600_000, P2: 24 * 3_600_000, P3: 72 * 3_600_000 }, p1AmountMinor: 100_000, fourEyesMinor: 100_000 },
  };
  return createPostgresServices(input);
}

beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  now = 1_000_000;
});

async function settleSale(svc: ReturnType<typeof createPostgresServices>, orderId: string, sellerId: string, gross: number, commission: number): Promise<void> {
  await db.exec(`INSERT INTO order_settlements VALUES ('${orderId}','${sellerId}','XOF',${gross},${commission})`);
  await svc.ledger.post({
    idempotencyKey: `capture:${orderId}`,
    currency: "XOF",
    description: "capture",
    reference: orderId,
    postings: [
      { account: "PSP_CLEARING", side: "DEBIT", amount: gross },
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: gross, ownerId: orderId },
    ],
  });
  await svc.ledger.post({
    idempotencyKey: `settle:${orderId}`,
    currency: "XOF",
    description: "répartition",
    reference: orderId,
    postings: [
      { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: gross, ownerId: orderId },
      { account: "SELLER_AVAILABLE", side: "CREDIT", amount: gross - commission, ownerId: sellerId },
      { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: commission },
    ],
  });
}

describe("retours persistés", () => {
  it("cycle complet : verrou, inversion de répartition, remboursement confirmé", async () => {
    const svc = build();
    await settleSale(svc, "o1", "s1", 100_000, 10_000);

    expect((await svc.returns.request({ returnId: "r1", orderId: "o1", deliveredAt: now, reason: "cassé", refundableMinor: 100_000 }, "CUSTOMER")).ok).toBe(true);
    expect(await svc.gate.reasons("o1")).toEqual(["return:r1"]);
    await svc.returns.decide("r1", "SELLER", true);
    await svc.returns.markShipped("r1", "CARRIER");
    await svc.returns.markReceived("r1", "CARRIER");
    expect((await svc.returns.inspect("r1", "SELLER", { kind: "FULL" })).ok).toBe(true);

    const started = await svc.returns.startRefund("r1");
    expect(started.ok).toBe(true);
    expect((await svc.returns.get("r1"))?.state).toBe("REFUND_PENDING");
    expect(await svc.ledger.balance("CUSTOMER_FUNDS_HELD", "o1", "XOF")).toBe(100_000);
    expect(await svc.ledger.balance("SELLER_AVAILABLE", "s1", "XOF")).toBe(0);

    expect((await svc.returns.confirmRefunded("r1")).ok).toBe(true);
    expect((await svc.returns.get("r1"))?.state).toBe("REFUNDED");
    expect(await svc.gate.reasons("o1")).toEqual([]);
    expect(await svc.ledger.isBalanced()).toBe(true);
  });

  it("un second remboursement au-delà du payé est refusé par la base", async () => {
    const svc = build();
    await settleSale(svc, "o2", "s2", 60_000, 6_000);
    expect(await svc.refunds.allocate("return:x", "o2", 60_000)).toBe(true);
    expect(await svc.refunds.allocate("return:y", "o2", 1)).toBe(false);
  });
});

describe("litiges persistés", () => {
  it("preuves, décision, délai d'appel puis clôture ; le verrou est levé", async () => {
    const svc = build();
    await settleSale(svc, "o3", "s3", 50_000, 5_000);

    expect((await svc.disputes.open({ disputeId: "d1", orderId: "o3", openedBy: "CUSTOMER", claimedMinor: 50_000 })).ok).toBe(true);
    await svc.disputes.addEvidence("d1", { by: "CUSTOMER", kind: "PHOTO", ref: "photo-1" });
    await svc.disputes.closeEvidence("d1");
    await svc.disputes.propose("d1", { outcome: "CUSTOMER_FAVOR", refundMinor: 10_000, rationale: "photo" });
    expect((await svc.disputes.decide("d1", { id: "agent-1", role: "AGENT" }, "SELLER_FAVOR", 0)).ok).toBe(true);
    expect((await svc.disputes.get("d1"))?.state).toBe("DECIDED");

    now += 2_000;
    const closed = await svc.disputes.close("d1");
    expect(closed.ok).toBe(true);
    if (closed.ok) expect(closed.refundMinor).toBe(0);
    expect((await svc.disputes.get("d1"))?.state).toBe("CLOSED");
    expect(await svc.gate.reasons("o3")).toEqual([]);
  });

  it("l'IA ne décide pas ; quatre yeux exige une personne différente", async () => {
    const svc = build();
    await settleSale(svc, "o4", "s4", 200_000, 20_000);
    await svc.disputes.open({ disputeId: "d2", orderId: "o4", openedBy: "CUSTOMER", claimedMinor: 200_000 });
    await svc.disputes.addEvidence("d2", { by: "CUSTOMER", kind: "MESSAGE", ref: "m1" });
    await svc.disputes.closeEvidence("d2");

    const ai = await svc.disputes.decide("d2", { id: "ai", role: "AI" }, "CUSTOMER_FAVOR", 60_000);
    expect(ai.ok).toBe(false);
    if (!ai.ok) expect(ai.code).toBe("AI_CANNOT_DECIDE");

    expect((await svc.disputes.decide("d2", { id: "agent-1", role: "SENIOR" }, "CUSTOMER_FAVOR", 60_000)).ok).toBe(true);
    expect((await svc.disputes.get("d2"))?.state).toBe("UNDER_REVIEW");
    const same = await svc.disputes.approve("d2", { id: "agent-1", role: "SENIOR" });
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.code).toBe("SAME_PERSON");
    expect((await svc.disputes.approve("d2", { id: "agent-2", role: "SENIOR" })).ok).toBe(true);
  });
});

describe("centre d'opérations persistant", () => {
  it("ingestion idempotente, quatre yeux, pulpe d'audit intègre", async () => {
    const svc = build();
    const open = await svc.ops.ingest({ source: "PAYMENT", sourceId: "e1", kind: "AMOUNT_MISMATCH", detail: "écart", orderId: "o1", amountAtStakeMinor: 200_000 });
    expect(open.severity).toBe("P1");
    expect((await svc.ops.ingest({ source: "PAYMENT", sourceId: "e1", kind: "AMOUNT_MISMATCH", detail: "écart", orderId: "o1" })).id).toBe(open.id);

    await svc.ops.claim(open.id, { id: "fin-1", role: "FINANCE" });
    await svc.ops.resolve(open.id, { id: "fin-1", role: "FINANCE" }, "REFUNDED", "remboursé");
    expect((await svc.ops.get(open.id))?.status).toBe("PENDING_APPROVAL");
    const same = await svc.ops.approve(open.id, { id: "fin-1", role: "FINANCE" });
    expect(same.ok).toBe(false);
    expect((await svc.ops.approve(open.id, { id: "admin-1", role: "ADMIN" })).ok).toBe(true);
    expect((await svc.ops.get(open.id))?.status).toBe("RESOLVED");
    expect(await svc.ops.audit.verify()).toBeNull();
    expect((await svc.ops.dashboard()).open).toBe(0);
  });
});
