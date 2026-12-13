import { describe, expect, it } from "vitest";
import { Inventory } from "@nakul/inventory";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { Marketplace, seedDev, slugify, DEV_PASSWORD, type User } from "./index.js";

function setup() {
  let t = 1_000_000;
  const provider = new FakeProvider("s");
  const payments = new PaymentService(new Ledger(), provider);
  const inventory = new Inventory();
  const attention: string[] = [];
  const m = new Marketplace({
    now: () => t, inventory, payments, commissionBps: 1000, deliveryFeeMinor: 2000, currency: "XOF",
    paymentTtlMinutes: 15, sessionTtlMs: 3_600_000, providerPrefix: "fake", onAttention: (c) => attention.push(c.kind),
  });
  const seed = seedDev(m, inventory);
  const login = (email: string) => { const r = m.login(email, DEV_PASSWORD); if (!r.ok) throw new Error("login"); return r.value.user; };
  const pay = (orderId: string, amount: number) => {
    const { body, signature } = provider.signedWebhook({ providerEventId: `e_${orderId}`, type: "payment.succeeded", providerReference: `fake_${orderId}`, amount, currency: "XOF", sequence: 1, occurredAt: "2026-01-01T00:00:00Z" });
    const out = payments.handleWebhook(body, signature);
    if (out.status === "APPLIED") m.applyEffects(out.effects);
    return out;
  };
  return { m, payments, inventory, seed, login, pay, attention, tick: (ms: number) => { t += ms; } };
}
const addr = { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" };


const get = <T,>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.value; };

/** Achète le canapé (vendeur 1), paie, et renvoie l'id du colis. */
function sale(env: ReturnType<typeof setup>, title = "Canapé", qty = 1) {
  const { m, login, pay } = env;
  const buyer = login("acheteur@nakul.test");
  const p = m.listProducts({ search: title }).items[0]!;
  const o = get(m.checkout(buyer, { items: [{ productId: p.id, quantity: qty }], address: addr, idempotencyKey: `k-${Math.random().toString(36).slice(2)}-xx` })).order;
  pay(o.id, o.totalMinor);
  return { buyer, orderId: o.id, parcelId: o.parcels[0]!.id, product: p, totalMinor: o.totalMinor };
}

describe("centre vendeur : commandes", () => {
  it("expose les actions autorisées par la machine d'états, pas plus", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const { parcelId } = sale(env);
    const so = () => get(env.m.sellerOrder(s1, parcelId));
    expect(so().actions).toEqual(["accept", "reject"]);
    get(env.m.sellerAction(s1, parcelId, "accept"));
    expect(so().actions).toEqual(["prepare"]);
    expect(env.m.sellerAction(s1, parcelId, "accept")).toMatchObject({ ok: false, code: "INVALID_STATE" });
    get(env.m.sellerAction(s1, parcelId, "prepare"));
    get(env.m.sellerAction(s1, parcelId, "ready"));
    expect(so().actions).toEqual([]);
  });

  it("un autre vendeur ne peut ni lire ni traiter le colis (NOT_FOUND, sans fuite)", () => {
    const env = setup();
    const s2 = env.login("vendeur2@nakul.test");
    const { parcelId } = sale(env);
    expect(env.m.sellerOrder(s2, parcelId)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(env.m.sellerAction(s2, parcelId, "accept")).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(get(env.m.sellerOrders_(s2))).toHaveLength(0);
  });

  it("filtre par état et recherche ; les données client disparaissent une fois la commande refusée", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const a = sale(env); sale(env, "Table");
    expect(get(env.m.sellerOrders_(s1, { state: "PAID" }))).toHaveLength(2);
    expect(get(env.m.sellerOrders_(s1, { q: "canap" }))).toHaveLength(1);
    expect(get(env.m.sellerOrders_(s1, { q: "zzz" }))).toHaveLength(0);
    expect(get(env.m.sellerOrder(s1, a.parcelId)).ship?.phone).toBe(addr.phone);
    get(env.m.sellerAction(s1, a.parcelId, "reject", "Rupture"));
    expect(get(env.m.sellerOrder(s1, a.parcelId)).ship).toBeNull();
  });

  it("gains : estimation provisoire avant la livraison, valeur enregistrée au registre après", async () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const { parcelId, product } = sale(env);
    get(env.m.sellerAction(s1, parcelId, "accept"));
    expect(get(env.m.sellerOrder(s1, parcelId)).earnings).toMatchObject({ basis: "ESTIMATE", commissionMinor: 28500, netMinor: product.priceMinor - 28500, commissionBps: 1000 });
    for (const a of ["prepare", "ready"] as const) get(env.m.sellerAction(s1, parcelId, a));
    for (let i = 0; i < 5; i++) get(await env.m.simulateCarrierStep(parcelId));
    const e = get(env.m.sellerOrder(s1, parcelId)).earnings;
    expect(e).toEqual({ basis: "RECORDED", commissionMinor: 28500, netMinor: product.priceMinor - 28500 });
    expect(get(env.m.sellerFinance(s1))).toMatchObject({ pendingMinor: product.priceMinor - 28500, availableMinor: 0, settledOrders: 1, grossSettledMinor: product.priceMinor, commissionSettledMinor: 28500, inProgressEstimateMinor: 0, payoutsSupported: true });
  });
});

describe("centre vendeur : synthèse", () => {
  it("compte, ventes brutes sans livraison, taux nuls quand le dénominateur est nul, rien de fictif", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const empty = get(env.m.sellerSummary(s1));
    expect(empty.current).toMatchObject({ orders: 0, grossMinor: 0, avgBasketMinor: null, acceptanceRate: null, refusalRate: null, returnRate: null, medianDecisionMs: null });
    expect(empty.topProducts).toEqual([]);
    const a = sale(env); const b = sale(env, "Table", 2);
    get(env.m.sellerAction(s1, a.parcelId, "accept"));
    get(env.m.sellerAction(s1, b.parcelId, "reject", "Indisponible"));
    env.tick(5000);
    const s = get(env.m.sellerSummary(s1, { from: 0, to: 2_000_000 }));
    expect(s.current.orders).toBe(2);
    expect(s.current.retainedOrders).toBe(1);
    expect(s.current.grossMinor).toBe(285000);
    expect(s.current.avgBasketMinor).toBe(285000);
    expect(s.current.acceptanceRate).toBe(0.5);
    expect(s.current.refusalRate).toBe(0.5);
    expect(s.statusBreakdown).toMatchObject({ ACCEPTED: 1 });
    expect(s.topProducts).toEqual([{ productId: a.product.id, title: "Canapé 3 places", quantity: 1, revenueMinor: 285000 }]);
    expect(s.series.reduce((t, d) => t + d.orders, 0)).toBe(2);
  });

  it("À traiter : priorités fixes, comptes réels, liens existants", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    sale(env);
    const todo = get(env.m.sellerSummary(s1)).todo;
    expect(todo[0]).toMatchObject({ id: "new-orders", priority: 1, count: 1 });
    expect(todo.map((t) => t.priority)).toEqual([...todo.map((t) => t.priority)].sort());
    expect(todo.find((t) => t.id === "low-stock")?.count).toBe(1); // étagère : 2 en stock, seuil 3
    for (const t of todo) expect(t.href.startsWith("/")).toBe(true);
  });

  it("refuse une période incohérente ou trop longue", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    expect(env.m.sellerSummary(s1, { from: 10, to: 5 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.sellerSummary(s1, { from: 0, to: 400 * 86_400_000 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("centre vendeur : stock", () => {
  it("distingue physique, réservé, disponible ; journal append-only avec justification obligatoire", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const { product } = sale(env);
    const row = () => get(env.m.sellerStock(s1)).items.find((i) => i.id === product.id)!;
    expect(row()).toMatchObject({ onHand: 5, reserved: 1, available: 4 });
    expect(env.m.adjustStock(s1, product.id, { onHand: 9, reason: " " })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.adjustStock(s1, product.id, { onHand: 5, reason: "x" })).toMatchObject({ ok: false });
    expect(env.m.adjustStock(s1, product.id, { onHand: 0, reason: "Inventaire" })).toMatchObject({ ok: false, code: "CONFLICT" }); // 1 déjà réservé
    get(env.m.adjustStock(s1, product.id, { onHand: 9, reason: "Réception fournisseur" }));
    expect(row()).toMatchObject({ onHand: 9, available: 8 });
    const moves = get(env.m.sellerStockMoves(s1, { productId: product.id })).items;
    expect(moves.map((x) => [x.kind, x.delta, x.onHandAfter])).toEqual([["ADJUSTMENT", 4, 9], ["INITIAL", 5, 5]]);
    expect(moves[0]!.reason).toBe("Réception fournisseur");
  });

  it("la collecte du colis écrit un mouvement SALE", async () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const { parcelId, product } = sale(env, "Canapé", 2);
    for (const a of ["accept", "prepare", "ready"] as const) get(env.m.sellerAction(s1, parcelId, a));
    get(await env.m.simulateCarrierStep(parcelId)); get(await env.m.simulateCarrierStep(parcelId));
    const moves = get(env.m.sellerStockMoves(s1, { productId: product.id })).items;
    expect(moves[0]).toMatchObject({ kind: "SALE", delta: -2, onHandAfter: 3 });
  });

  it("un autre vendeur ne peut pas ajuster ni lire le stock d'un produit étranger", () => {
    const env = setup();
    const s2 = env.login("vendeur2@nakul.test");
    const p = env.m.listProducts({ search: "Canapé" }).items[0]!;
    expect(env.m.adjustStock(s2, p.id, { onHand: 1, reason: "x" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(env.m.sellerProduct(s2, p.id)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(get(env.m.sellerStockMoves(s2, { productId: p.id })).items).toEqual([]);
  });
});

describe("centre vendeur : catalogue, import, actions groupées", () => {
  it("catalogue : recherche, filtres, tri, pagination et explication de non-visibilité", () => {
    const env = setup();
    const s2 = env.login("vendeur2@nakul.test");
    const all = get(env.m.sellerCatalog(s2));
    expect(all.total).toBe(4);
    expect(all.counts).toMatchObject({ all: 4, pending: 1, published: 4 });
    expect(get(env.m.sellerCatalog(s2, { status: "pending" })).items.map((p) => p.title)).toEqual(["Bureau (en attente de modération)"]);
    expect(get(env.m.sellerCatalog(s2, { q: "lit" })).total).toBe(1);
    expect(get(env.m.sellerCatalog(s2, { sort: "price_asc", limit: 2 })).items.map((p) => p.priceMinor)).toEqual([18000, 85000]);
    expect(get(env.m.sellerCatalog(s2, { limit: 2, offset: 3 })).items).toHaveLength(1);
    const pend = get(env.m.sellerCatalog(s2, { status: "pending" })).items[0]!;
    expect(pend.visibility.live).toBe(false);
    expect(pend.visibility.reasons.join(" ")).toMatch(/attente de validation/);
  });

  it("référence (SKU) unique par boutique ; seuil d'alerte validé", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test"), s2 = env.login("vendeur2@nakul.test");
    get(env.m.createProduct(s1, { title: "A", category: "Autres", priceMinor: 1000, stock: 1, sku: "REF-1" }));
    expect(env.m.createProduct(s1, { title: "B", category: "Autres", priceMinor: 1000, stock: 1, sku: "ref-1" })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(env.m.createProduct(s2, { title: "B", category: "Autres", priceMinor: 1000, stock: 1, sku: "REF-1" }).ok).toBe(true); // autre boutique : permis
    expect(env.m.createProduct(s1, { title: "C", category: "Autres", priceMinor: 1000, stock: 1, lowStockAt: -1 })).toMatchObject({ ok: false });
  });

  it("import : validation à blanc sans effet, puis création des seules lignes valides avec rapport ligne par ligne", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const rows = [
      { title: "Fauteuil", category: "Salon", priceMinor: 45000, stock: 3, sku: "F-1" },
      { title: "", category: "Salon", priceMinor: 100, stock: 1 },
      { title: "Pouf", category: "Salon", priceMinor: -5, stock: 1 },
      { title: "Fauteuil bis", category: "Salon", priceMinor: 45000, stock: 3, sku: "f-1" },
      { title: "Lampe", category: "Déco", priceMinor: 9000, stock: "x" },
    ];
    const before = get(env.m.sellerCatalog(s1)).total;
    const dry = get(env.m.sellerImport(s1, rows, true));
    expect(dry).toMatchObject({ dryRun: true, total: 5, valid: 1, invalid: 4, created: 0 });
    expect(get(env.m.sellerCatalog(s1)).total).toBe(before);
    const real = get(env.m.sellerImport(s1, rows, false));
    expect(real).toMatchObject({ created: 1, invalid: 4 });
    expect(real.results[3]).toMatchObject({ line: 4, ok: false });
    expect(get(env.m.sellerCatalog(s1)).total).toBe(before + 1);
    expect(env.m.sellerImport(s1, [], true)).toMatchObject({ ok: false });
    expect(env.m.sellerImport(s1, Array(501).fill({}), true)).toMatchObject({ ok: false });
  });

  it("actions groupées : uniquement ses produits ; un id étranger compte comme introuvable", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test"), s2 = env.login("vendeur2@nakul.test");
    const mine = get(env.m.sellerCatalog(s1)).items.map((p) => p.id);
    const foreign = get(env.m.sellerCatalog(s2)).items[0]!.id;
    expect(get(env.m.sellerBulk(s1, [...mine, foreign], "unpublish"))).toEqual({ changed: 3, unchanged: 0, notFound: 1 });
    expect(get(env.m.sellerCatalog(s1)).counts.draft).toBe(3);
    expect(get(env.m.sellerCatalog(s2)).counts.draft).toBe(0);
    expect(env.m.listProducts({ search: "Canapé" }).total).toBe(0);
    expect(get(env.m.sellerBulk(s1, mine, "publish"))).toEqual({ changed: 3, unchanged: 0, notFound: 0 });
    expect(env.m.sellerBulk(s1, mine, "delete")).toMatchObject({ ok: false });
    expect(env.m.sellerBulk(s1, [], "publish")).toMatchObject({ ok: false });
  });
});

describe("centre vendeur : finances, réclamations, profil", () => {
  it("transactions : règlement relu dans le registre, filtres, aucun montant inventé", async () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    expect(get(env.m.sellerTransactions(s1)).items).toEqual([]);
    const { parcelId, product } = sale(env);
    for (const a of ["accept", "prepare", "ready"] as const) get(env.m.sellerAction(s1, parcelId, a));
    for (let i = 0; i < 5; i++) get(await env.m.simulateCarrierStep(parcelId));
    const t = get(env.m.sellerTransactions(s1));
    expect(t.total).toBe(1);
    expect(t.items[0]).toMatchObject({ kind: "SETTLEMENT", status: "PENDING", grossMinor: product.priceMinor, commissionMinor: 28500, amountMinor: product.priceMinor - 28500, parcelId });
    expect(get(env.m.sellerTransactions(s1, { kind: "WITHDRAWAL" })).items).toEqual([]);
    expect(get(env.m.sellerTransactions(env.login("vendeur2@nakul.test"))).items).toEqual([]);
  });

  it("réclamations : visibles du seul vendeur concerné, lecture seule", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test"), s2 = env.login("vendeur2@nakul.test");
    const { buyer, parcelId } = sale(env);
    get(env.m.openClaim(buyer, parcelId, "Article abîmé"));
    expect(get(env.m.sellerClaims(s1))).toMatchObject([{ sellerOrderId: parcelId, reason: "Article abîmé" }]);
    expect(get(env.m.sellerClaims(s2))).toEqual([]);
    expect(get(env.m.sellerOrder(s1, parcelId)).claims).toHaveLength(1);
    expect(get(env.m.sellerSummary(s1)).todo.some((t) => t.id === "claims")).toBe(true);
  });

  it("profil : modifiable même en attente de validation ; la validation reste une décision admin", () => {
    const env = setup();
    const v = get(env.m.register({ email: "n@x.fr", password: "12345678", name: "N", role: "SELLER", storeName: "Nouvelle" }));
    const p0 = get(env.m.sellerProfile(v));
    expect(p0.onboarding).toMatchObject({ done: 0, total: 6 });
    expect(p0.onboarding.steps.find((x) => x.id === "store-approved")?.done).toBe(false);
    expect(env.m.sellerUpdateStore(v, { phone: "abc" })).toMatchObject({ ok: false });
    expect(env.m.sellerUpdateStore(v, { description: "x".repeat(2000) })).toMatchObject({ ok: false });
    expect(env.m.sellerUpdateStore(v, { city: "" })).toMatchObject({ ok: false });
    get(env.m.sellerUpdateStore(v, { phone: "77 123 45 67", description: "Mobilier artisanal fabriqué à Thiès.", address: "Zone industrielle, Thiès" }));
    const p1 = get(env.m.sellerProfile(v));
    expect(p1.onboarding.steps.filter((x) => x.done).map((x) => x.id)).toEqual(["contact", "description", "address"]);
    expect(p1.store.status).toBe("PENDING"); // cocher des étapes ne valide jamais la boutique
  });
});

describe("centre vendeur : modifications concurrentes", () => {
  it("refuse d'écraser une fiche modifiée depuis son ouverture, accepte avec la bonne version", () => {
    const env = setup();
    const s1 = env.login("vendeur1@nakul.test");
    const p = get(env.m.sellerCatalog(s1)).items[0]!;
    env.tick(10);
    get(env.m.updateProduct(s1, p.id, { description: "Première modification, assez longue." }));
    expect(env.m.updateProduct(s1, p.id, { description: "Autre", expectedUpdatedAt: p.updatedAt })).toMatchObject({ ok: false, code: "CONFLICT" });
    const fresh = get(env.m.sellerProduct(s1, p.id));
    env.tick(10);
    expect(env.m.updateProduct(s1, p.id, { description: "Seconde, à jour.", expectedUpdatedAt: fresh.updatedAt }).ok).toBe(true);
  });
});
