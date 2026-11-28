import { describe, expect, it } from "vitest";
import { Inventory } from "@nakul/inventory";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { Marketplace, seedDev, DEV_PASSWORD, validateAttributes, DEFAULT_TAXONOMY } from "./index.js";

function setup() {
  let t = 1_000_000_000_000;
  const provider = new FakeProvider("s");
  const payments = new PaymentService(new Ledger(), provider);
  const inventory = new Inventory();
  const audit: Array<{ actor: string; action: string; subject: string; detail: string }> = [];
  const cases: string[] = [];
  const m = new Marketplace({
    now: () => t, inventory, payments, commissionBps: 1000, deliveryFeeMinor: 2000, currency: "XOF", paymentTtlMinutes: 15, sessionTtlMs: 3_600_000, providerPrefix: "fake",
    audit: (e) => audit.push(e), onAttention: (c) => cases.push(`${c.source}:${c.kind}`),
  });
  const seed = seedDev(m, inventory);
  const login = (email: string) => { const r = m.login(email, DEV_PASSWORD); if (!r.ok) throw new Error(`login ${email}`); return r.value.user; };
  const pay = (orderId: string, amount: number) => {
    const { body, signature } = provider.signedWebhook({ providerEventId: `e_${orderId}`, type: "payment.succeeded", providerReference: `fake_${orderId}`, amount, currency: "XOF", sequence: 1, occurredAt: "2026-01-01T00:00:00Z" });
    const out = payments.handleWebhook(body, signature);
    if (out.status === "APPLIED") m.applyEffects(out.effects);
  };
  return { m, seed, audit, cases, login, pay, tick: (ms: number) => { t += ms; } };
}
const get = <T,>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.value; };

describe("taxonomie : catégories et attributs pilotés par les données", () => {
  it("la taxonomie par défaut est cohérente : identifiants uniques, parents existants, attributs bien formés", () => {
    const ids = new Set(DEFAULT_TAXONOMY.map((c) => c.id));
    expect(ids.size).toBe(DEFAULT_TAXONOMY.length);
    for (const c of DEFAULT_TAXONOMY) {
      if (c.parentId) expect(ids.has(c.parentId)).toBe(true);
      for (const a of c.attributes) { expect(a.key).toMatch(/^[a-z_]+$/); if (a.type === "enum") expect(a.options?.length).toBeGreaterThan(0); }
    }
    expect(DEFAULT_TAXONOMY.filter((c) => c.parentId === null).length).toBeGreaterThanOrEqual(10); // plusieurs familles, pas un seul domaine
  });

  it("une catégorie se retrouve par id, nom, alias ou ancien libellé, sans tenir compte des accents", () => {
    const { m } = setup();
    expect(m.resolveCategory("Salon")?.id).toBe("salon");
    expect(m.resolveCategory("electromenager")?.id).toBe("electromenager");
    expect(m.resolveCategory("Électroménager")?.id).toBe("electromenager");
    expect(m.resolveCategory("Déco")?.id).toBe("decoration");
    expect(m.resolveCategory("inconnue")).toBeUndefined();
  });

  it("aucun attribut n'est obligatoire ; les valeurs invalides ou inconnues sont refusées", () => {
    const { m, login } = setup();
    const v = login("vendeur4@nakul.test");
    const base = { title: "Téléphone test", category: "Smartphones", priceMinor: 50000, stock: 2 };
    const bare = get(m.createProduct(v, base));
    expect(bare.attributes).toEqual({});
    expect(bare.missingAttributes).toEqual(expect.arrayContaining(["État", "Stockage"]));
    expect(m.createProduct(v, { ...base, attributes: { storage: "7 To" } })).toMatchObject({ ok: false });
    expect(m.createProduct(v, { ...base, attributes: { screen_inches: "grand" } })).toMatchObject({ ok: false });
    expect(m.createProduct(v, { ...base, attributes: { size: "M" } })).toMatchObject({ ok: false }); // attribut d'une autre famille
    expect(m.createProduct(v, { ...base, category: "Rayon inconnu" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const ok = get(m.createProduct(v, { ...base, attributes: { storage: "128 Go", screen_inches: 6.1, condition: "Neuf" } }));
    expect(ok.attributes).toEqual({ storage: "128 Go", screen_inches: 6.1, condition: "Neuf" });
    expect(ok.missingAttributes).not.toContain("Stockage");
  });

  it("validateAttributes : types, unités et champs vidés", () => {
    const defs = DEFAULT_TAXONOMY.find((c) => c.id === "alimentation")!.attributes;
    expect(validateAttributes(defs, { net_weight_g: 250, organic: true, origin: " Casamance " })).toEqual({ ok: true, value: { net_weight_g: 250, organic: true, origin: "Casamance" } });
    expect(validateAttributes(defs, { organic: "oui" })).toMatchObject({ ok: false });
    expect(validateAttributes(defs, { net_weight_g: -1 })).toMatchObject({ ok: false });
    expect(validateAttributes(defs, { origin: "" })).toEqual({ ok: true, value: {} });
    expect(validateAttributes(defs, [] as unknown)).toMatchObject({ ok: false });
  });

  it("changer de catégorie ne garde que les attributs encore applicables", () => {
    const { m, login } = setup();
    const v = login("vendeur4@nakul.test");
    const p = get(m.createProduct(v, { title: "Appareil", category: "Smartphones", priceMinor: 1000, stock: 1, attributes: { storage: "256 Go", color: "Noir" } }));
    const moved = get(m.updateProduct(v, p.id, { category: "Informatique" }));
    expect(moved.categoryId).toBe("informatique");
    expect(moved.attributes).toEqual({ storage: "256 Go" }); // « color » n'existe pas en informatique
  });

  it("les catégories publiques cumulent les sous-catégories et ne listent que des rayons non vides", () => {
    const { m } = setup();
    const cats = m.categories();
    const maison = cats.find((c) => c.slug === "maison-ameublement")!;
    expect(maison.count).toBe(6);
    expect(cats.find((c) => c.slug === "salon")).toMatchObject({ parentId: "maison-ameublement", count: 2 });
    expect(cats.find((c) => c.slug === "autres")).toBeUndefined(); // aucun produit : pas de rayon vide
    expect(cats.filter((c) => c.parentId === null).length).toBeGreaterThanOrEqual(10);
    const detail = get(m.categoryDetail("maison-ameublement"));
    expect(detail.children.map((c) => c.slug)).toEqual(expect.arrayContaining(["salon", "chambre"]));
    expect(detail.capabilities).toContain("spatial_placement");
    expect(m.categoryDetail("autres")).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("la liste d'une catégorie parente inclut ses sous-catégories ; les filtres dépendent de la catégorie", () => {
    const { m } = setup();
    expect(m.listProducts({ category: "maison-ameublement" }).total).toBe(6);
    expect(m.listProducts({ category: "salon" }).total).toBe(2);
    const phones = m.listProducts({ category: "telephones-electronique" });
    expect(phones.total).toBe(3);
    const labels = phones.facets.attributes.map((a) => a.label);
    expect(labels).toEqual(expect.arrayContaining(["État", "Stockage"]));
    expect(phones.facets.brands.map((b) => b.name)).toEqual(expect.arrayContaining(["Sahel Mobile", "Teranga Tech"]));
    // un catalogue de vêtements n'a pas les filtres d'un catalogue informatique
    const mode = m.listProducts({ category: "mode" });
    expect(mode.facets.attributes.map((a) => a.key)).toContain("size");
    expect(mode.facets.attributes.map((a) => a.key)).not.toContain("storage");
    // filtre d'attribut appliqué dans la bonne catégorie, ignoré ailleurs
    expect(m.listProducts({ category: "telephones-electronique", attrs: { storage: "128 Go" } }).total).toBe(1);
    expect(m.listProducts({ category: "mode", attrs: { storage: "128 Go" } }).total).toBe(mode.total);
    expect(m.listProducts({ category: "telephones-electronique", brand: "Sahel Mobile" }).total).toBe(2);
    expect(m.listProducts({ category: "rayon-inconnu" }).total).toBe(0);
  });

  it("la recherche couvre tout le catalogue : titre, marque, catégorie, attributs, sans tenir compte des accents", () => {
    const { m } = setup();
    expect(m.listProducts({ search: "sahel" }).items.map((p) => p.title)).toContain("Smartphone 128 Go");
    expect(m.listProducts({ search: "electromenager" }).items.map((p) => p.title)).toContain("Réfrigérateur 2 portes");
    expect(m.listProducts({ search: "reconditionne" }).items.map((p) => p.title)).toContain("Smartphone reconditionné 64 Go");
    expect(m.listProducts({ search: "robe wax" }).total).toBe(1); // tous les mots doivent correspondre
    expect(m.listProducts({ search: "zzzz" }).total).toBe(0);
    expect(m.suggest("sma").products.map((p) => p.title)).toContain("Smartphone 128 Go");
    expect(m.suggest("beaute").categories.map((c) => c.slug)).toContain("beaute");
  });

  it("les expériences enrichies ne sont proposées que si les données existent : un téléphone n'est jamais « plaçable »", () => {
    const { m } = setup();
    const sofa = m.listProducts({ search: "Canapé" }).items[0]!;
    expect(sofa.experiences).toEqual([{ id: "spatial_placement", available: true, missing: [] }]);
    const phone = m.listProducts({ search: "Smartphone 128" }).items[0]!;
    expect(phone.experiences).toEqual([]);
    expect(phone.dimensionsMm).toBeNull();
    expect(phone.attributes.map((a) => a.label)).toEqual(expect.arrayContaining(["Stockage", "Taille d'écran"]));
    expect(phone.attributes.find((a) => a.key === "screen_inches")?.value).toBe("6.5 pouces");
    const fridge = m.listProducts({ search: "Réfrigérateur" }).items[0]!;
    expect(fridge.experiences[0]).toMatchObject({ id: "spatial_placement", available: true });
    // meuble sans dimensions : éligible mais pas disponible, avec la donnée manquante nommée
    const v = setup().login("vendeur1@nakul.test");
    const env = setup();
    const own = get(env.m.createProduct(env.login("vendeur1@nakul.test"), { title: "Fauteuil sans cotes", category: "Salon", priceMinor: 1000, stock: 1 }));
    env.m.adminModerate(env.login("admin@nakul.test"), own.id, "APPROVED");
    expect(env.m.listProducts({ search: "sans cotes" }).items[0]!.experiences).toEqual([{ id: "spatial_placement", available: false, missing: ["dimensions"] }]);
    expect(v.id).toBeTruthy();
  });

  it("gestion des catégories : droits serveur, motif obligatoire pour désactiver, audit avant/après, aucun produit supprimé", () => {
    const env = setup();
    const { m, audit } = env;
    const mod = env.login("moderateur@nakul.test");
    // lecture : auditeur oui, écriture : non, refus journalisé
    expect(get(m.adminCategories(env.login("auditeur@nakul.test"))).canManage).toBe(false);
    expect(m.adminUpdateCategory(env.login("auditeur@nakul.test"), "salon", { active: false, reason: "test" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(m.adminUpdateCategory(env.login("support@nakul.test"), "salon", { order: 5 })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(audit.some((a) => a.action === "ACCESS_DENIED")).toBe(true);
    expect(m.adminUpdateCategory(env.login("acheteur@nakul.test"), "salon", { order: 5 })).toMatchObject({ ok: false });
    // désactivation motivée
    expect(m.adminUpdateCategory(mod, "jeux-video", { active: false })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    get(m.adminUpdateCategory(mod, "jeux-video", { active: false, reason: "Catégorie suspendue : aucun vendeur conforme" }));
    expect(m.categories().find((c) => c.slug === "jeux-video")).toBeUndefined();
    const total = m.listProducts({}).total;
    expect(total).toBe(20); // aucun produit supprimé ni masqué par la désactivation d'une catégorie
    expect(m.createProduct(env.login("vendeur4@nakul.test"), { title: "Jeu", category: "Jeux vidéo", priceMinor: 1000, stock: 1 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(m.taxonomyTree().some((c) => c.id === "jeux-video")).toBe(false);
    const entry = audit.find((a) => a.action === "CATEGORY_UPDATE")!;
    expect(JSON.parse(entry.detail)).toMatchObject({ role: "CATALOG_MODERATOR", reason: expect.stringContaining("suspendue"), before: { active: true }, after: { active: false } });
    // réactivation, renommage, ordre, doublon
    get(m.adminUpdateCategory(mod, "jeux-video", { active: true }));
    expect(m.adminUpdateCategory(mod, "jeux-video", { active: true })).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(m.adminUpdateCategory(mod, "jeux-video", { name: "Beauté" })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(m.adminUpdateCategory(mod, "jeux-video", { order: -1 })).toMatchObject({ ok: false });
    get(m.adminUpdateCategory(mod, "jeux-video", { name: "Gaming et consoles", order: 5 }));
    expect(m.categories()[0]!.slug).toBe("jeux-video"); // réordonné sans toucher à l'interface
    expect(m.listProducts({ search: "gaming" }).items.length).toBeGreaterThan(0); // le nom affiché suit la taxonomie
  });

  it("création de catégories : parent valide, trois niveaux maximum, nom unique, héritage des attributs", () => {
    const env = setup();
    const mod = env.login("moderateur@nakul.test");
    const c = get(env.m.adminCreateCategory(mod, { name: "Tablettes", parentId: "telephones-electronique", reason: "Nouvelle gamme" }));
    expect(c).toMatchObject({ id: "tablettes", parentId: "telephones-electronique", active: true });
    expect(env.m.attributeDefs("tablettes").map((a) => a.key)).toContain("storage"); // hérité du parent
    expect(env.m.adminCreateCategory(mod, { name: "tablettes" })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(env.m.adminCreateCategory(mod, { name: "X" })).toMatchObject({ ok: false });
    expect(env.m.adminCreateCategory(mod, { name: "Orpheline", parentId: "nope" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    const l2 = get(env.m.adminCreateCategory(mod, { name: "Tablettes enfant", parentId: "tablettes" }));
    expect(env.m.adminCreateCategory(mod, { name: "Trop profond", parentId: l2.id })).toMatchObject({ ok: false });
    expect(env.m.adminCreateCategory(env.login("finance@nakul.test"), { name: "Interdit" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const sellerProduct = get(env.m.createProduct(env.login("vendeur4@nakul.test"), { title: "Tablette", category: "tablettes", priceMinor: 1000, stock: 1, attributes: { storage: "64 Go" } }));
    expect(sellerProduct.categoryPath.map((x) => x.slug)).toEqual(["telephones-electronique", "tablettes"]);
  });
});
