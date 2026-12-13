import { PGlite } from "@electric-sql/pglite";
import { Inventory } from "../../inventory/src/index.js";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { beforeEach, describe, expect, it } from "vitest";
import { DEV_PASSWORD, Marketplace, seedDev } from "../../marketplace/src/index.js";
import { migrate, PgLedger, PgOrderRepository, PgPaymentPort, PgPaymentService } from "./index.js";

const addr = { fullName: "Awa Ndiaye", phone: "+221700000000", city: "Dakar", line: "Rue 1" };

let db: PGlite;
let ledger: PgLedger;
let payments: PgPaymentService;
let port: PgPaymentPort;
let orders: PgOrderRepository;
let provider: FakeProvider;

beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  provider = new FakeProvider("s");
  ledger = new PgLedger(db);
  payments = new PgPaymentService(db, ledger, provider);
  port = new PgPaymentPort(payments);
  orders = new PgOrderRepository(db);
});

function setup() {
  let now = 1_000_000;
  const inventory = new Inventory();
  const cache = new PaymentService(new Ledger(), new FakeProvider("s"));
  const m = new Marketplace({
    now: () => now,
    inventory,
    payments: cache,
    finance: port,
    orders,
    commissionBps: 1000,
    deliveryFeeMinor: 2000,
    currency: "XOF",
    paymentTtlMinutes: 15,
    sessionTtlMs: 3_600_000,
    providerPrefix: "fake",
  });
  const seed = seedDev(m, inventory);
  const product = m.createProduct(seed.sellers[0]!, {
    title: "Produit persistant",
    category: "Salon",
    priceMinor: 10_000,
    stock: 5,
    description: "Test de bout en bout PostgreSQL.",
  });
  if (!product.ok) throw new Error(product.message);
  if (!m.adminModerate(seed.admin, product.value.id, "APPROVED").ok) throw new Error("moderation");
  const login = m.login("acheteur@nakul.test", DEV_PASSWORD);
  if (!login.ok) throw new Error("login");
  return { m, cache, inventory, product: product.value, buyer: login.value.user, tick: (ms: number) => { now += ms; } };
}

describe("checkout durable : Marketplace + PaymentPort + PgOrderRepository", () => {
  it("initie le paiement et persiste la commande dans PostgreSQL", async () => {
    const { m, cache, product, buyer } = setup();
    const r = await m.checkoutWithPort(buyer, {
      items: [{ productId: product.id, quantity: 1 }],
      address: addr,
      idempotencyKey: "pg-checkout-key-1",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const orderId = r.value.order.id;
    const paymentId = `pay_${orderId}`;
    expect(r.value.created).toBe(true);
    expect(r.value.order.paymentStatus).toBe("PENDING");

    expect(await orders.getOrder(orderId)).toMatchObject({
      buyerId: buyer.id,
      totalMinor: 12_000,
      currency: "XOF",
      paymentId,
    });
    expect((await orders.listSellerOrdersByOrder(orderId))[0]).toMatchObject({ state: "CREATED" });

    expect((await port.get(paymentId))?.status).toBe("PENDING");
    expect(cache.get(paymentId)?.status).toBe("PENDING");
    expect(await ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(0);
  });

  it("confirme le paiement, applique les effets et persiste l'état payé", async () => {
    const { m, cache, product, buyer } = setup();
    const r = await m.checkoutWithPort(buyer, {
      items: [{ productId: product.id, quantity: 1 }],
      address: addr,
      idempotencyKey: "pg-checkout-key-2",
    });
    if (!r.ok) throw new Error(r.message);
    const orderId = r.value.order.id;
    const paymentId = `pay_${orderId}`;

    const { body, signature } = provider.signedWebhook({
      providerEventId: "evt_pg_1",
      type: "payment.succeeded",
      providerReference: `fake_${orderId}`,
      amount: 12_000,
      currency: "XOF",
      sequence: 1,
      occurredAt: "2026-01-01T00:00:00Z",
    });
    expect(await m.handlePaymentWebhook(body, signature)).toMatchObject({ status: "APPLIED" });

    expect((await port.get(paymentId))?.status).toBe("SUCCEEDED");
    expect(cache.get(paymentId)?.status).toBe("SUCCEEDED");
    expect(await ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(12_000);

    const parcelId = r.value.order.parcels[0]!.id;
    expect((await orders.getSellerOrder(parcelId))?.state).toBe("PAID");
    expect(m.getOrderFor(buyer, orderId)).toMatchObject({ ok: true, value: { paymentStatus: "SUCCEEDED" } });
  });

  it("règle une commande livrée dans PostgreSQL puis réplique le ledger mémoire", async () => {
    const { m, cache, product, buyer } = setup();
    const r = await m.checkoutWithPort(buyer, {
      items: [{ productId: product.id, quantity: 1 }],
      address: addr,
      idempotencyKey: "pg-checkout-key-4",
    });
    if (!r.ok) throw new Error(r.message);
    const orderId = r.value.order.id;
    const parcelId = r.value.order.parcels[0]!.id;

    const { body, signature } = provider.signedWebhook({
      providerEventId: "evt_pg_settle",
      type: "payment.succeeded",
      providerReference: `fake_${orderId}`,
      amount: 12_000,
      currency: "XOF",
      sequence: 1,
      occurredAt: "2026-01-01T00:00:00Z",
    });
    if ((await m.handlePaymentWebhook(body, signature)).status !== "APPLIED") throw new Error("webhook");

    const login = m.login("vendeur1@nakul.test", DEV_PASSWORD);
    if (!login.ok) throw new Error("login vendeur");
    for (const a of ["accept", "prepare", "ready"] as const) {
      const step = m.sellerAction(login.value.user, parcelId, a);
      if (!step.ok) throw new Error(`${a}: ${step.message}`);
    }
    for (let i = 0; i < 5; i++) {
      const step = await m.simulateCarrierStep(parcelId);
      if (!step.ok) throw new Error(step.message);
    }

    const so = await orders.getSellerOrder(parcelId);
    expect(so?.state).toBe("DELIVERED");
    expect(so?.settled).toBe(true);
    const storeId = so!.storeId;

    expect(await ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(0);
    expect(await ledger.balance("SELLER_PENDING", storeId)).toBe(9_000);
    expect(await ledger.balance("PLATFORM_COMMISSION")).toBe(1_000);
    expect(await ledger.balance("DELIVERY_REVENUE")).toBe(2_000);

    expect(cache.ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(0);
    expect(cache.ledger.balance("SELLER_PENDING", storeId)).toBe(9_000);
    expect(cache.ledger.balance("PLATFORM_COMMISSION")).toBe(1_000);
    expect(cache.ledger.balance("DELIVERY_REVENUE")).toBe(2_000);
  });

  it("réhydrate le cache de lecture depuis PostgreSQL après un redémarrage", async () => {
    const { m, product, buyer } = setup();
    const r = await m.checkoutWithPort(buyer, {
      items: [{ productId: product.id, quantity: 1 }],
      address: addr,
      idempotencyKey: "pg-checkout-key-5",
    });
    if (!r.ok) throw new Error(r.message);
    const orderId = r.value.order.id;
    const parcelId = r.value.order.parcels[0]!.id;

    const { body, signature } = provider.signedWebhook({
      providerEventId: "evt_pg_restart",
      type: "payment.succeeded",
      providerReference: `fake_${orderId}`,
      amount: 12_000,
      currency: "XOF",
      sequence: 1,
      occurredAt: "2026-01-01T00:00:00Z",
    });
    if ((await m.handlePaymentWebhook(body, signature)).status !== "APPLIED") throw new Error("webhook");
    const login = m.login("vendeur1@nakul.test", DEV_PASSWORD);
    if (!login.ok) throw new Error("login vendeur");
    for (const a of ["accept", "prepare", "ready"] as const) {
      const step = m.sellerAction(login.value.user, parcelId, a);
      if (!step.ok) throw new Error(step.message);
    }
    for (let i = 0; i < 5; i++) {
      const step = await m.simulateCarrierStep(parcelId);
      if (!step.ok) throw new Error(step.message);
    }
    const so = await orders.getSellerOrder(parcelId);

    const restartedPayments = new PaymentService(new Ledger(), new FakeProvider("s"));
    const restarted = new Marketplace({
      now: () => 1_000_000,
      inventory: new Inventory(),
      payments: restartedPayments,
      finance: port,
      orders,
      commissionBps: 1000,
      deliveryFeeMinor: 2000,
      currency: "XOF",
      paymentTtlMinutes: 15,
      sessionTtlMs: 3_600_000,
      providerPrefix: "fake",
    });
    await restarted.hydrate();

    expect(restartedPayments.get(`pay_${orderId}`)?.status).toBe("SUCCEEDED");
    expect(await restarted.getOrderFor(buyer, orderId)).toMatchObject({
      ok: true,
      value: { paymentStatus: "SUCCEEDED", parcels: [{ id: parcelId, state: "DELIVERED" }] },
    });
    expect(restartedPayments.ledger.balance("SELLER_PENDING", so!.storeId)).toBe(9_000);
    expect(restartedPayments.ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(0);
  });

  it("expire un paiement échu via le port et persiste l'annulation", async () => {
    const { m, product, buyer, tick } = setup();
    const r = await m.checkoutWithPort(buyer, {
      items: [{ productId: product.id, quantity: 1 }],
      address: addr,
      idempotencyKey: "pg-checkout-key-3",
    });
    if (!r.ok) throw new Error(r.message);
    const orderId = r.value.order.id;

    tick(16 * 60_000);
    // Le prestataire ne connaît pas la référence : l'expiration locale est appliquée après le délai.
    await m.sweep();

    expect((await port.get(`pay_${orderId}`))?.status).toBe("EXPIRED");
    expect((await orders.getOrder(orderId))?.id).toBe(orderId);
    expect((await orders.getSellerOrder(r.value.order.parcels[0]!.id))?.state).toBe("EXPIRED");
  });
});
