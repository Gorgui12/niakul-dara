import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { PgOrderRepository, migrate, type OrderRecord, type SellerOrderRecord } from "./index.js";

let db: PGlite;
let repo: PgOrderRepository;

beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  repo = new PgOrderRepository(db);
});

const order: OrderRecord = {
  id: "o1",
  buyerId: "b1",
  address: { fullName: "Awa", phone: "+221700000000", city: "Dakar", line: "Rue 1" },
  totalMinor: 12000,
  currency: "XOF",
  paymentId: "p1",
  sellerOrderIds: ["so1", "so2"],
  createdAt: 1_000,
};

const so1: SellerOrderRecord = {
  id: "so1",
  orderId: "o1",
  storeId: "s1",
  state: "PAID",
  lines: [{ productId: "pr1", title: "Thé", quantity: 2, unitMinor: 3000 }],
  subtotalMinor: 6000,
  deliveryMinor: 1000,
  reservationIds: ["res:o1:pr1"],
  settled: false,
  history: [
    { state: "CREATED", at: 900, actor: "BUYER" },
    { state: "PAID", at: 1000, actor: "SYSTEM", note: "capture" },
  ],
};

const so2: SellerOrderRecord = {
  id: "so2",
  orderId: "o1",
  storeId: "s2",
  state: "PAID",
  lines: [{ productId: "pr2", title: "Café", quantity: 1, unitMinor: 5000 }],
  subtotalMinor: 5000,
  deliveryMinor: 1000,
  reservationIds: [],
  settled: false,
  history: [{ state: "PAID", at: 1000, actor: "SYSTEM" }],
};

describe("PgOrderRepository : noyau boutique persistant", () => {
  it("enregistre et relit une commande avec ses sous-commandes, sans altérer les données", async () => {
    await repo.saveOrderGraph(order, [so1, so2]);
    expect(await repo.getOrder("o1")).toEqual(order);
    expect(await repo.listSellerOrdersByOrder("o1")).toEqual([so1, so2]);
    expect(await repo.getSellerOrder("so1")).toEqual(so1);
    expect((await repo.listSellerOrdersByStore("s1")).map((x) => x.id)).toEqual(["so1"]);
    expect((await repo.listOrdersByBuyer("b1")).map((x) => x.id)).toEqual(["o1"]);
    expect(await repo.sellerOrderUpdatedAt("so1")).toBe(1000);
  });

  it("upsert idempotent : un rejeu met à jour l'état et le règlement sans doublon", async () => {
    await repo.saveOrderGraph(order, [so1]);
    await repo.saveOrderGraph(order, [{
      ...so1,
      state: "DELIVERED",
      settled: true,
      history: [...so1.history, { state: "DELIVERED", at: 2000, actor: "SYSTEM" }],
    }]);
    const got = await repo.getSellerOrder("so1");
    expect(got).toMatchObject({ state: "DELIVERED", settled: true });
    expect(got?.history.at(-1)).toEqual({ state: "DELIVERED", at: 2000, actor: "SYSTEM" });
    const count = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM seller_orders`);
    expect(count.rows[0]!.n).toBe(1);
    expect(await repo.sellerOrderUpdatedAt("so1")).toBe(2000);
  });

  it("normalise la devise et refuse un code qui n'est pas ISO 4217", async () => {
    await repo.saveOrder({ ...order, currency: "xof" });
    expect((await repo.getOrder("o1"))?.currency).toBe("XOF");
    await expect(repo.saveOrder({ ...order, id: "o2", currency: "EURO" })).rejects.toThrow(/Devise invalide/);
  });

  it("enregistre une commande et ses sous-commandes de façon atomique", async () => {
    const invalid: SellerOrderRecord = { ...so2, state: "ÉTAT_INCONNU" };
    await expect(repo.saveOrderGraph(order, [so1, invalid])).rejects.toThrow(/check/i);
    expect(await repo.getOrder("o1")).toBeUndefined();
    expect(await repo.getSellerOrder("so1")).toBeUndefined();
  });
});
