import { PGlite } from "@electric-sql/pglite";
import { MemoryLedgerPort, type LedgerPort } from "@nakul/ledger";
import { beforeEach, describe, expect, it } from "vitest";
import { PgLedger, PgLedgerPort, migrate } from "./index.js";

let pg: PgLedgerPort;

beforeEach(async () => {
  const db = new PGlite();
  await migrate(db);
  pg = new PgLedgerPort(new PgLedger(db));
});

async function capture(port: LedgerPort) {
  return port.post({
    idempotencyKey: "cap",
    currency: "XOF",
    description: "Encaissement",
    reference: "o1",
    postings: [
      { account: "PSP_CLEARING", side: "DEBIT", amount: 100_000 },
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: 100_000, ownerId: "o1" },
    ],
  });
}

describe("LedgerPort : parité mémoire ↔ PostgreSQL", () => {
  it("idempotence, soldes, liste et contre-passation identiques", async () => {
    const mem = new MemoryLedgerPort();
    for (const port of [mem, pg]) {
      const first = await capture(port);
      expect(first.created).toBe(true);
      expect(first.transaction.postings).toHaveLength(2);

      const replay = await capture(port);
      expect(replay.created).toBe(false);
      expect(replay.transaction.id).toBe(first.transaction.id);

      expect(await port.balance("CUSTOMER_FUNDS_HELD", "o1", "XOF")).toBe(100_000);
      expect((await port.balances("CUSTOMER_FUNDS_HELD")).get("XOF")).toBe(100_000);
      expect(await port.isBalanced()).toBe(true);
      expect(await port.list()).toHaveLength(1);
      expect((await port.findByKey("cap"))?.reference).toBe("o1");

      const reversal = await port.reverse(first.transaction.id, "rev", "Remboursement");
      expect(reversal.reversesTransactionId).toBe(first.transaction.id);
      expect([...reversal.postings.map((p) => p.side)].sort()).toEqual(["CREDIT", "DEBIT"]);
      expect(await port.balance("CUSTOMER_FUNDS_HELD", "o1", "XOF")).toBe(0);
      expect(await port.isBalanced()).toBe(true);
      expect(await port.list()).toHaveLength(2);
      expect(await port.findByKey("inconnue")).toBeUndefined();
    }
  });
});
