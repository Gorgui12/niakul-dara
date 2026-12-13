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

describe("comptes", () => {
  it("mot de passe haché, session révocable, identifiants faux refusés", () => {
    const { m } = setup();
    expect(m.login("acheteur@nakul.test", "mauvais").ok).toBe(false);
    expect(m.login("inconnu@x.fr", DEV_PASSWORD).ok).toBe(false);
    const r = m.login("acheteur@nakul.test", DEV_PASSWORD);
    if (!r.ok) throw new Error();
    expect(m.authenticate(r.value.token)?.role).toBe("BUYER");
    m.logout(r.value.token);
    expect(m.authenticate(r.value.token)).toBeNull();
  });
  it("l'inscription publique ne peut pas créer un admin et crée une boutique EN ATTENTE", () => {
    const { m } = setup();
    expect(m.register({ email: "a@b.fr", password: "12345678", name: "x", role: "ADMIN" as never }).ok).toBe(false);
    const v = m.register({ email: "v@b.fr", password: "12345678", name: "V", role: "SELLER", storeName: "Ma boutique" });
    if (!v.ok) throw new Error();
    expect(m.sellerProfile(v.value)).toMatchObject({ ok: true, value: { store: { status: "PENDING" } } });
    expect(m.createProduct(v.value, { title: "x", category: "Autres", priceMinor: 1, stock: 1 })).toMatchObject({ ok: false, code: "STORE_NOT_APPROVED" });
    expect(m.register({ email: "V@b.fr", password: "12345678", name: "V", role: "BUYER" })).toMatchObject({ ok: false, code: "CONFLICT" });
  });
  it("session expirée refusée", () => {
    const { m, tick } = setup();
    const r = m.login("acheteur@nakul.test", DEV_PASSWORD);
    if (!r.ok) throw new Error();
    tick(3_600_001);
    expect(m.authenticate(r.value.token)).toBeNull();
  });
});

describe("catalogue et panier", () => {
  it("n'affiche que les produits approuvés de boutiques approuvées ; recherche et tri", () => {
    const { m } = setup();
    const all = m.listProducts({});
    expect(all.total).toBe(20);
    expect(all.items.some((p) => p.title.includes("modération"))).toBe(false);
    expect(m.listProducts({ search: "lit" }).items.map((p) => p.title)).toContain("Lit double 160 cm");
    const asc = m.listProducts({ sort: "price_asc" }).items.map((p) => p.priceMinor);
    expect([...asc].sort((a, b) => a - b)).toEqual(asc);
  });
  it("le serveur recalcule les prix : le client n'envoie que id et quantité", () => {
    const { m } = setup();
    const p = m.listProducts({}).items[0]!;
    const q = m.quote([{ productId: p.id, quantity: 2 }, { productId: p.id, quantity: 1 }]);
    if (!q.ok) throw new Error();
    expect(q.value.subtotalMinor).toBe(p.priceMinor * 3);
    expect(q.value.totalMinor).toBe(p.priceMinor * 3 + 2000);
  });
  it("rejette quantités invalides et produits inconnus", () => {
    const { m } = setup();
    expect(m.quote([{ productId: "nope", quantity: 1 }]).ok).toBe(false);
    const p = m.listProducts({}).items[0]!;
    for (const q of [0, -1, 1.5, 21]) expect(m.quote([{ productId: p.id, quantity: q }]).ok).toBe(false);
  });
});

describe("slugs, catégories publiques et flux", () => {
  it("slugs lisibles, sans accents, uniques et stables après renommage", () => {
    const { m, login } = setup();
    const v1 = login("vendeur1@nakul.test");
    const a = m.createProduct(v1, { title: "Canapé 3 places", category: "Salon", priceMinor: 1000, stock: 1 });
    if (!a.ok) throw new Error();
    expect(a.value.slug).toBe("canape-3-places-2"); // collision avec le produit du jeu d'essai
    m.updateProduct(v1, a.value.id, { title: "Tout autre titre" });
    const again = m.sellerProducts(v1);
    if (!again.ok) throw new Error();
    expect(again.value.find((p) => p.id === a.value.id)!.slug).toBe("canape-3-places-2");
    expect(slugify("Étagère & Rangement — été")).toBe("etagere-et-rangement-ete");
  });
  it("produit trouvable par slug ; catégories avec compteur ; boutique publique ; flux sans produit caché", () => {
    const { m } = setup();
    expect(m.getProduct("canape-3-places")).toMatchObject({ ok: true, value: { title: "Canapé 3 places", categorySlug: "salon" } });
    expect(m.categories().find((c) => c.slug === "salon")).toMatchObject({ name: "Salon", count: 2 });
    expect(m.listProducts({ category: "salon" }).total).toBe(2);
    const st = m.publicStore("maison-teranga-demo");
    expect(st).toMatchObject({ ok: true, value: { productCount: 3 } });
    expect(m.publicStore("boutique-nouvelle-demo").ok).toBe(false); // boutique non validée : invisible
    const feed = m.catalogFeed();
    expect(feed.products).toHaveLength(20);
    expect(feed.products.some((p) => p.slug.startsWith("bureau"))).toBe(false); // non modéré
    expect(feed.stores.map((x) => x.slug)).not.toContain("boutique-nouvelle-demo");
  });
  it("toute modification publique notifie le cache (création, modération, stock via commande)", () => {
    const events: string[][] = [];
    const s = setup();
    (s.m as unknown as { o: { onCatalogChange?: (t: string[]) => void } }).o.onCatalogChange = (t) => events.push(t);
    const v1 = s.login("vendeur1@nakul.test");
    s.m.createProduct(v1, { title: "Nouveau", category: "Salon", priceMinor: 1000, stock: 1 });
    expect(events).toHaveLength(1);
    const buyer = s.login("acheteur@nakul.test");
    const p = s.m.listProducts({}).items[0]!;
    s.m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "notify-key-12" });
    expect(events).toHaveLength(2);
  });
});

describe("commande et paiement", () => {
  it("le retour du client ne vaut pas paiement : seule la confirmation du prestataire passe la commande en payée", () => {
    const { m, login, pay } = setup();
    const buyer = login("acheteur@nakul.test");
    const p = m.listProducts({}).items[0]!;
    const c = m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "key-12345678" });
    if (!c.ok) throw new Error(JSON.stringify(c));
    expect(c.value.order.paymentStatus).toBe("PENDING");
    expect(c.value.order.parcels[0]!.state).toBe("CREATED");
    pay(c.value.order.id, c.value.order.totalMinor);
    const after = m.getOrderFor(buyer, c.value.order.id);
    if (!after.ok) throw new Error();
    expect(after.value.parcels[0]!.state).toBe("PAID");
    expect(after.value.paymentStatus).toBe("SUCCEEDED");
  });
  it("double soumission : même clé = même commande, un seul stock réservé", () => {
    const { m, login, inventory } = setup();
    const buyer = login("acheteur@nakul.test");
    const p = m.listProducts({ search: "Étagère" }).items[0]!;
    const a = m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "same-key-1234" });
    const b = m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "same-key-1234" });
    if (!a.ok || !b.ok) throw new Error();
    expect(b.value.order.id).toBe(a.value.order.id);
    expect(b.value.created).toBe(false);
    expect(inventory.available(p.id)).toBe(1);
  });
  it("jamais de survente : le dernier article n'est vendu qu'une fois", () => {
    const { m, login } = setup();
    const buyer = login("acheteur@nakul.test");
    const p = m.listProducts({ search: "Étagère" }).items[0]!; // stock 2
    expect(m.checkout(buyer, { items: [{ productId: p.id, quantity: 2 }], address: addr, idempotencyKey: "first-key-123" }).ok).toBe(true);
    expect(m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "second-key-12" })).toMatchObject({ ok: false, code: "OUT_OF_STOCK" });
  });
  it("paiement expiré : commande expirée et stock libéré", async () => {
    const { m, login, inventory, tick } = setup();
    const buyer = login("acheteur@nakul.test");
    const p = m.listProducts({ search: "Étagère" }).items[0]!;
    const c = m.checkout(buyer, { items: [{ productId: p.id, quantity: 2 }], address: addr, idempotencyKey: "expire-key-12" });
    if (!c.ok) throw new Error();
    expect(inventory.available(p.id)).toBe(0);
    tick(16 * 60_000);
    expect(await m.sweep()).toBe(1);
    expect(inventory.available(p.id)).toBe(2);
    const o = m.getOrderFor(buyer, c.value.order.id);
    if (!o.ok) throw new Error();
    expect(o.value.parcels[0]!.state).toBe("EXPIRED");
  });
  it("un acheteur ne voit pas la commande d'un autre", () => {
    const { m, login } = setup();
    const buyer = login("acheteur@nakul.test");
    const other = m.register({ email: "autre@x.fr", password: "12345678", name: "Autre", role: "BUYER" });
    if (!other.ok) throw new Error();
    const p = m.listProducts({}).items[0]!;
    const c = m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "own-key-12345" });
    if (!c.ok) throw new Error();
    expect(m.getOrderFor(other.value, c.value.order.id)).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
  it("adresse incomplète ou clé manquante refusées", () => {
    const { m, login } = setup();
    const buyer = login("acheteur@nakul.test");
    const p = m.listProducts({}).items[0]!;
    expect(m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: { ...addr, line: "" }, idempotencyKey: "k-123456789" }).ok).toBe(false);
    expect(m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: "" }).ok).toBe(false);
  });
});

describe("vendeurs : isolation et cycle de vie", () => {
  function paidOrder() {
    const s = setup();
    const buyer = s.login("acheteur@nakul.test");
    const prod = s.m.listProducts({ search: "Canapé" }).items[0]!; // boutique 1
    const c = s.m.checkout(buyer, { items: [{ productId: prod.id, quantity: 1 }], address: addr, idempotencyKey: "life-key-1234" });
    if (!c.ok) throw new Error();
    s.pay(c.value.order.id, c.value.order.totalMinor);
    return { ...s, buyer, prod, order: c.value.order, parcelId: c.value.order.parcels[0]!.id };
  }
  it("un vendeur ne voit ni n'agit sur la commande d'un autre vendeur", () => {
    const { m, login, parcelId } = paidOrder();
    const s2 = login("vendeur2@nakul.test");
    expect(m.sellerOrders_(s2)).toMatchObject({ ok: true, value: [] });
    expect(m.sellerAction(s2, parcelId, "accept")).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
  it("un vendeur ne peut modifier ni le produit ni le stock d'un autre en changeant l'id", () => {
    const { m, login, prod } = paidOrder();
    const s2 = login("vendeur2@nakul.test");
    expect(m.updateProduct(s2, prod.id, { priceMinor: 1, stock: 999 })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(m.getProduct(prod.id)).toMatchObject({ ok: true, value: { priceMinor: 285000 } });
  });
  it("boutique non validée : accès refusé avec statut explicite", () => {
    const { m, login } = setup();
    expect(m.sellerOrders_(login("vendeur3@nakul.test"))).toMatchObject({ ok: false, code: "STORE_NOT_APPROVED" });
  });
  it("transitions validées par le domaine ; cycle complet jusqu'au règlement dans le ledger", async () => {
    const { m, login, parcelId, payments } = paidOrder();
    const s1 = login("vendeur1@nakul.test");
    expect(m.sellerAction(s1, parcelId, "ready")).toMatchObject({ ok: false, code: "INVALID_STATE" }); // saut interdit
    for (const a of ["accept", "prepare", "ready"] as const) expect(m.sellerAction(s1, parcelId, a).ok).toBe(true);
    for (let i = 0; i < 5; i++) expect((await m.simulateCarrierStep(parcelId)).ok).toBe(true);
    expect((await m.simulateCarrierStep(parcelId)).ok).toBe(false); // livré : plus rien à avancer
    const f = m.sellerFinance(s1);
    expect(f).toMatchObject({ ok: true, value: { pendingMinor: 285000 - 28500, settledOrders: 1 } });
    expect(payments.ledger.balance("PLATFORM_COMMISSION")).toBe(28500);
    expect(payments.ledger.isBalanced()).toBe(true);
  });
  it("refus vendeur : motif obligatoire, stock libéré, remboursement signalé à un humain", () => {
    const { m, login, parcelId, inventory, prod, attention } = paidOrder();
    const s1 = login("vendeur1@nakul.test");
    expect(m.sellerAction(s1, parcelId, "reject")).toMatchObject({ ok: false });
    expect(m.sellerAction(s1, parcelId, "reject", "Rupture réelle").ok).toBe(true);
    expect(inventory.available(prod.id)).toBe(5);
    expect(attention).toContain("REFUND_DUE");
  });
  it("modification d'un produit approuvé : repasse en modération", () => {
    const { m, login, prod } = paidOrder();
    const s1 = login("vendeur1@nakul.test");
    m.updateProduct(s1, prod.id, { title: "Nouveau titre" });
    expect(m.getProduct(prod.id).ok).toBe(false);
  });
});

describe("admin", () => {
  it("réservé aux admins ; modération rend le produit visible ; validation boutique", () => {
    const { m, login } = setup();
    const buyer = login("acheteur@nakul.test");
    const admin = login("admin@nakul.test");
    expect(m.adminStores(buyer)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(m.adminModerate(login("vendeur1@nakul.test") as User, "x", "APPROVED")).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const pending = m.adminProducts(admin, "PENDING");
    if (!pending.ok) throw new Error();
    expect(pending.value).toHaveLength(1);
    expect(m.adminModerate(admin, pending.value[0]!.id, "REJECTED")).toMatchObject({ ok: false });
    expect(m.adminModerate(admin, pending.value[0]!.id, "APPROVED").ok).toBe(true);
    expect(m.listProducts({}).total).toBe(21);
    const st = m.adminStores(admin);
    if (!st.ok) throw new Error();
    const waiting = st.value.find((s) => s.status === "PENDING")!;
    m.adminSetStore(admin, waiting.id, "APPROVED");
    expect(m.sellerOrders_(login("vendeur3@nakul.test")).ok).toBe(true);
  });
});

describe("filtres, tri, facettes et suggestions", () => {
  it("filtre par prix, vendeur et disponibilité côté serveur", () => {
    const { m } = setup();
    const all = m.listProducts({});
    const prices = all.items.map((p) => p.priceMinor).sort((a, b) => a - b);
    const mid = prices[Math.floor(prices.length / 2)]!;
    const cheap = m.listProducts({ maxPrice: mid });
    expect(cheap.items.every((p) => p.priceMinor <= mid)).toBe(true);
    expect(cheap.total).toBeLessThan(all.total);
    const dear = m.listProducts({ minPrice: mid });
    expect(dear.items.every((p) => p.priceMinor >= mid)).toBe(true);
    const slug = all.items[0]!.store.slug;
    const one = m.listProducts({ store: slug });
    expect(one.items.length).toBeGreaterThan(0);
    expect(one.items.every((p) => p.store.slug === slug)).toBe(true);
    expect(m.listProducts({ store: "inconnu" }).total).toBe(0);
  });
  it("tri nouveautés et prix ; produits non publiés jamais listés", () => {
    const { m } = setup();
    const asc = m.listProducts({ sort: "price_asc" }).items.map((p) => p.priceMinor);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const nw = m.listProducts({ sort: "new" }).items.map((p) => p.updatedAt);
    expect(nw).toEqual([...nw].sort((a, b) => b - a));
    expect(m.listProducts({ search: "en attente" }).total).toBe(0);
  });
  it("les facettes décrivent le périmètre recherche+catégorie, avant les filtres de prix", () => {
    const { m } = setup();
    const f = m.listProducts({ minPrice: 99_999_999 }).facets!;
    const base = m.listProducts({}).facets!;
    expect(f).toEqual(base);
    expect(base.priceMinMinor).toBeLessThanOrEqual(base.priceMaxMinor!);
    expect(base.stores.reduce((n, s) => n + s.count, 0)).toBe(m.listProducts({}).total);
  });
  it("la recherche classe les correspondances de titre avant celles de description", () => {
    const { m } = setup();
    const r = m.listProducts({ search: "canapé" }).items;
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]!.title.toLowerCase()).toContain("canapé");
  });
  it("suggestions : seulement ce qui existe, minimum 2 caractères", () => {
    const { m } = setup();
    expect(m.suggest("c")).toEqual({ products: [], categories: [] });
    const s = m.suggest("sal");
    expect(s.categories.map((c) => c.slug)).toContain("salon");
    const p = m.suggest("table");
    expect(p.products.length).toBeGreaterThan(0);
    expect(p.products.every((x) => x.title.toLowerCase().includes("table"))).toBe(true);
    expect(m.suggest("zzzzzz")).toEqual({ products: [], categories: [] });
  });
});
