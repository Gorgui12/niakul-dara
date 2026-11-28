import { describe, expect, it } from "vitest";
import { Inventory } from "@nakul/inventory";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { Marketplace, seedDev, DEV_PASSWORD, can, permissionsOf, STAFF_ROLES } from "./index.js";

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
const addr = { fullName: "Awa Diop", phone: "771234567", city: "Dakar", line: "Sicap 6" };
function sale(env: ReturnType<typeof setup>) {
  const buyer = env.login("acheteur@nakul.test");
  const p = env.m.listProducts({ search: "Canapé" }).items[0]!;
  const o = get(env.m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: `k-${Math.random().toString(36).slice(2)}-xx` })).order;
  env.pay(o.id, o.totalMinor);
  return { orderId: o.id, parcelId: o.parcels[0]!.id, totalMinor: o.totalMinor };
}

describe("rôles et permissions du personnel", () => {
  it("la matrice sépare consultation, décision et gestion des accès ; l'auditeur est en lecture seule", () => {
    expect(permissionsOf(undefined)).toEqual([]);
    expect(can("AUDITOR", "sellers.decide")).toBe(false);
    expect(can("AUDITOR", "catalog.moderate")).toBe(false);
    expect(can("AUDITOR", "orders.customer_data")).toBe(false);
    expect(can("AUDITOR", "audit.view")).toBe(true);
    expect(can("FINANCE", "finance.view")).toBe(true);
    expect(can("FINANCE", "sellers.decide")).toBe(false);
    expect(can("CATALOG_MODERATOR", "finance.view")).toBe(false);
    expect(STAFF_ROLES.filter((r) => can(r, "access.manage"))).toEqual(["SUPER_ADMIN"]);
  });

  it("un compte ADMIN sans rôle de personnel n'a aucune permission", () => {
    const env = setup();
    const ghost = env.m.createUser("x@nakul.test", DEV_PASSWORD, "X", "ADMIN");
    expect(env.m.adminSummary(ghost)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminStores(ghost)).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("vendeurs et acheteurs sont refusés partout dans l'administration", () => {
    const env = setup();
    for (const u of [env.login("acheteur@nakul.test"), env.login("vendeur1@nakul.test")]) {
      expect(env.m.adminSummary(u)).toMatchObject({ ok: false, code: "FORBIDDEN" });
      expect(env.m.adminOrderList(u)).toMatchObject({ ok: false, code: "FORBIDDEN" });
      expect(env.m.adminStaff(u)).toMatchObject({ ok: false, code: "FORBIDDEN" });
      expect(env.m.adminDecideStore(u, env.seed.stores[0]!.id, { decision: "SUSPEND", reason: "test" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
  });

  it("chaque rôle voit uniquement ses modules ; le refus d'une écriture est journalisé", () => {
    const env = setup();
    const mod = env.login("moderateur@nakul.test");
    const fin = env.login("finance@nakul.test");
    expect(env.m.adminPayments(mod)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminCatalog(fin)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminCatalog(mod).ok).toBe(true);
    const before = env.audit.length;
    expect(env.m.adminDecideStore(mod, env.seed.stores[0]!.id, { decision: "SUSPEND", reason: "tentative" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.audit.length).toBe(before + 1);
    expect(env.audit.at(-1)).toMatchObject({ action: "ACCESS_DENIED", actor: mod.id });
    expect(env.m.adminStores(env.login("operations@nakul.test")).ok).toBe(true);
  });

  it("la synthèse masque la finance sans permission finance.view", () => {
    const env = setup();
    sale(env);
    expect(get(env.m.adminSummary(env.login("operations@nakul.test"))).finance).toBeNull();
    const f = get(env.m.adminSummary(env.login("finance@nakul.test"))).finance!;
    expect(f.confirmedVolumeMinor).toBeGreaterThan(0);
  });
});

describe("décisions sur les boutiques", () => {
  it("approbation, motif obligatoire pour refuser/suspendre, rejeu refusé, historique et audit", () => {
    const env = setup();
    const ops = env.login("operations@nakul.test");
    const pending = [...get(env.m.adminStores(ops))].find((s) => s.status === "PENDING")!;
    expect(env.m.adminDecideStore(ops, pending.id, { decision: "REJECT" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.adminDecideStore(ops, pending.id, { decision: "SUSPEND", reason: "non" })).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(get(env.m.adminDecideStore(ops, pending.id, { decision: "REQUEST_INFO", reason: "Merci de joindre votre adresse" })).reviewNote).toContain("adresse");
    expect(get(env.m.adminDecideStore(ops, pending.id, { decision: "APPROVE", expectedStatus: "PENDING" })).status).toBe("APPROVED");
    expect(env.m.adminDecideStore(ops, pending.id, { decision: "APPROVE" })).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(env.m.adminDecideStore(ops, pending.id, { decision: "APPROVE", expectedStatus: "PENDING" })).toMatchObject({ ok: false, code: "CONFLICT" });
    const sus = get(env.m.adminDecideStore(ops, pending.id, { decision: "SUSPEND", reason: "Plaintes répétées" }));
    expect(sus.status).toBe("SUSPENDED");
    expect(sus.reviewNote).toBe("Plaintes répétées");
    const detail = get(env.m.adminSeller(ops, pending.id));
    expect(detail.decisions.map((d) => d.kind)).toEqual(["SUSPEND", "APPROVE", "REQUEST_INFO"]);
    expect(detail.allowedDecisions).toEqual(["REACTIVATE"]);
    const a = env.audit.filter((e) => e.action.startsWith("STORE_"));
    expect(a.map((e) => e.action)).toEqual(["STORE_REQUEST_INFO", "STORE_APPROVE", "STORE_SUSPEND"]);
    expect(JSON.parse(a.at(-1)!.detail)).toMatchObject({ reason: "Plaintes répétées", before: { status: "APPROVED" }, after: { status: "SUSPENDED" }, role: "OPERATIONS" });
  });

  it("une boutique suspendue ne peut plus vendre et ses produits disparaissent du catalogue public", () => {
    const env = setup();
    const admin = env.login("admin@nakul.test");
    const s1 = env.login("vendeur1@nakul.test");
    expect(env.m.listProducts({ search: "Canapé" }).items).toHaveLength(1);
    get(env.m.adminDecideStore(admin, env.seed.stores[0]!.id, { decision: "SUSPEND", reason: "Contrôle qualité" }));
    expect(env.m.listProducts({ search: "Canapé" }).items).toHaveLength(0);
    expect(env.m.sellerProducts(s1)).toMatchObject({ ok: false, code: "STORE_NOT_APPROVED" });
    get(env.m.adminDecideStore(admin, env.seed.stores[0]!.id, { decision: "REACTIVATE", reason: "Contrôle terminé" }));
    expect(env.m.listProducts({ search: "Canapé" }).items).toHaveLength(1);
  });

  it("recherche, filtre et pagination de la liste vendeurs ; taux nuls quand il n'y a aucune donnée", () => {
    const env = setup();
    const aud = env.login("auditeur@nakul.test");
    const all = get(env.m.adminSellers(aud));
    expect(all.total).toBe(5);
    expect(all.counts).toMatchObject({ PENDING: 1, APPROVED: 4 });
    expect(get(env.m.adminSellers(aud, { status: "PENDING" })).items[0]!.name).toContain("Nouvelle");
    expect(get(env.m.adminSellers(aud, { q: "baobab" })).items).toHaveLength(1);
    expect(get(env.m.adminSellers(aud, { limit: 2 })).items).toHaveLength(2);
    const quiet = get(env.m.adminSellers(aud, { q: "baobab" })).items[0]!;
    expect(quiet.acceptanceRate).toBeNull();
    expect(quiet.claimRate).toBeNull();
    expect(get(env.m.adminSeller(aud, quiet.id)).allowedDecisions).toEqual([]);
  });
});

describe("modération du catalogue", () => {
  it("rejet motivé, historique conservé, conflit si le vendeur a modifié la fiche", () => {
    const env = setup();
    const mod = env.login("moderateur@nakul.test");
    const s2 = env.login("vendeur2@nakul.test");
    const p = get(env.m.adminCatalog(mod, { moderation: "PENDING" })).items[0]!;
    expect(p.title).toContain("Bureau");
    expect(env.m.adminModerate(mod, p.id, "REJECTED")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.adminModerate(mod, p.id, "APPROVED", "", p.updatedAt - 1)).toMatchObject({ ok: false, code: "CONFLICT" });
    get(env.m.adminModerate(mod, p.id, "REJECTED", "Photos manquantes", p.updatedAt));
    expect(env.m.adminModerate(mod, p.id, "REJECTED", "Photos manquantes")).toMatchObject({ ok: false, code: "INVALID_STATE" });
    const d = get(env.m.adminProduct(mod, p.id));
    expect(d.history).toHaveLength(1);
    expect(d.history[0]).toMatchObject({ decision: "REJECTED", note: "Photos manquantes", actorName: "Modérateur Catalogue", from: "PENDING" });
    expect(d.product.visibility.reasons.join(" ")).toContain("Photos manquantes");
    // Le contenu du vendeur n'est jamais modifié silencieusement.
    expect(get(env.m.sellerProducts(s2)).find((x) => x.id === p.id)!.title).toBe(p.title);
    expect(env.audit.some((e) => e.action === "PRODUCT_REJECTED" && e.subject === `product:${p.id}`)).toBe(true);
  });

  it("l'auditeur consulte mais ne modère pas", () => {
    const env = setup();
    const aud = env.login("auditeur@nakul.test");
    const p = get(env.m.adminCatalog(aud, { moderation: "PENDING" })).items[0]!;
    expect(env.m.adminModerate(aud, p.id, "APPROVED")).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(get(env.m.adminProduct(aud, p.id)).canModerate).toBe(false);
  });
});

describe("commandes, paiements et finances", () => {
  it("liste filtrable ; données client masquées sans permission ; chronologie = événements enregistrés", () => {
    const env = setup();
    const { orderId, parcelId } = sale(env);
    const sup = env.login("support@nakul.test");
    const aud = env.login("auditeur@nakul.test");
    const row = get(env.m.adminOrderList(sup, { q: orderId })).items[0]!;
    expect(row.buyer).toBe("Acheteur Test");
    expect(get(env.m.adminOrderList(aud, { q: orderId })).items[0]!.buyer).toBeNull();
    expect(get(env.m.adminOrderList(aud, { q: "acheteur@nakul.test" })).total).toBe(0);
    expect(get(env.m.adminOrderList(sup, { state: "PAID" })).total).toBe(1);
    expect(get(env.m.adminOrderList(sup, { payment: "FAILED" })).total).toBe(0);
    const det = get(env.m.adminOrder(sup, orderId));
    expect(det.buyer).toMatchObject({ masked: false, name: "Acheteur Test" });
    expect(get(env.m.adminOrder(aud, orderId)).buyer).toMatchObject({ masked: true, name: null, address: null });
    expect(det.timeline.map((e) => e.kind)).toContain("ORDER_CREATED");
    expect(det.timeline.some((e) => e.label.includes(`Colis ${parcelId} : PAID`))).toBe(true);
    // Sans permission finance : pas de référence prestataire ni d'écritures.
    expect(det.payment).not.toHaveProperty("providerReference");
    expect(det.ledger).toBeNull();
    const withFin = get(env.m.adminOrder(env.login("finance@nakul.test"), orderId));
    expect(withFin.payment).toHaveProperty("providerReference");
    expect(withFin.ledger!.length).toBeGreaterThan(0);
  });

  it("problèmes détectés : retard au-delà du seuil, escalade idempotente créant un cas sans changer le statut", () => {
    const env = setup();
    const { orderId, parcelId } = sale(env);
    const ops = env.login("operations@nakul.test");
    expect(get(env.m.adminOrderList(ops, { problem: true })).total).toBe(0);
    env.tick(25 * 3_600_000);
    const late = get(env.m.adminOrderList(ops, { problem: true }));
    expect(late.total).toBe(1);
    expect(late.items[0]!.problems[0]).toContain("en retard");
    expect(get(env.m.adminLogistics(ops, { filter: "retards" })).items[0]!.id).toBe(parcelId);
    expect(env.m.adminEscalateOrder(ops, orderId, "ok")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    get(env.m.adminEscalateOrder(ops, orderId, "Vendeur injoignable depuis 24 h"));
    get(env.m.adminEscalateOrder(ops, orderId, "Vendeur injoignable depuis 24 h"));
    expect(env.cases.filter((c) => c === "MANUAL:MANUAL_ESCALATION")).toHaveLength(1);
    expect(env.audit.filter((e) => e.action === "ORDER_ESCALATED")).toHaveLength(1);
    expect(get(env.m.adminOrder(ops, orderId)).parcels[0]!.state).toBe("PAID");
    expect(get(env.m.adminOrder(ops, orderId)).timeline.some((e) => e.kind === "ESCALATED")).toBe(true);
    expect(env.m.adminEscalateOrder(env.login("moderateur@nakul.test"), orderId, "Pas autorisé ici")).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("paiements : lecture finance uniquement ; soldes du registre distincts et jamais additionnés", () => {
    const env = setup();
    const { orderId, totalMinor } = sale(env);
    const fin = env.login("finance@nakul.test");
    expect(env.m.adminPayments(env.login("support@nakul.test"))).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const pays = get(env.m.adminPayments(fin));
    expect(pays.items[0]).toMatchObject({ orderId, status: "SUCCEEDED", amountMinor: totalMinor, capturedMinor: totalMinor, refundedMinor: 0 });
    expect(get(env.m.adminPayments(fin, { status: "FAILED" })).total).toBe(0);
    const f = get(env.m.adminFinance(fin));
    expect(f.invariants.balanced).toBe(true);
    expect(f.balances.customerFundsHeldMinor).toBeGreaterThan(0);
    expect(f.balances.platformCommissionMinor).toBe(0); // rien n'est reconnu avant la livraison
    expect(f.sellers).toEqual([]);
  });

  it("réclamations visibles du support, pas du modérateur", () => {
    const env = setup();
    const { parcelId } = sale(env);
    get(env.m.openClaim(env.login("acheteur@nakul.test"), parcelId, "Pied abîmé"));
    expect(get(env.m.adminClaims(env.login("support@nakul.test"))).items[0]).toMatchObject({ parcelId, reason: "Pied abîmé" });
    expect(env.m.adminClaims(env.login("moderateur@nakul.test"))).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("priorités filtrées par permission, avec explication, action recommandée et lien", () => {
    const env = setup();
    const sum = get(env.m.adminSummary(env.login("moderateur@nakul.test")));
    expect(sum.priorities.map((p) => p.id)).toEqual(["products-pending"]);
    expect(sum.priorities[0]).toMatchObject({ href: "/moderation", count: 1 });
    expect(sum.priorities[0]!.explanation.length).toBeGreaterThan(10);
    const ops = get(env.m.adminSummary(env.login("operations@nakul.test")));
    expect(ops.priorities.map((p) => p.id)).toContain("sellers-pending");
    expect(ops.priorities.map((p) => p.id)).not.toContain("products-pending");
    expect(get(env.m.adminSummary(env.login("admin@nakul.test"), { from: 0, to: 1000 })).series.length).toBeGreaterThan(0);
    expect(env.m.adminSummary(env.login("admin@nakul.test"), { from: 10, to: 5 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("accès du personnel", () => {
  it("seul le super administrateur gère les accès ; pas sur soi-même ; motif obligatoire ; audit avant/après", () => {
    const env = setup();
    const admin = env.login("admin@nakul.test");
    const sup = env.login("support@nakul.test");
    const staff = get(env.m.adminStaff(admin));
    expect(staff.staff).toHaveLength(7);
    expect(staff.canManage).toBe(true);
    expect(env.m.adminSetStaff(sup, admin.id, { staffRole: "AUDITOR", reason: "x y z" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminSetStaff(admin, admin.id, { staffRole: "AUDITOR", reason: "moi" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminSetStaff(admin, sup.id, { staffRole: "FINANCE" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.adminSetStaff(admin, sup.id, { staffRole: "ROOT", reason: "test" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(get(env.m.adminSetStaff(admin, sup.id, { staffRole: "FINANCE", reason: "Changement de poste" }))).toMatchObject({ staffRole: "FINANCE" });
    const e = env.audit.find((x) => x.action === "STAFF_ROLE_CHANGED")!;
    expect(JSON.parse(e.detail)).toMatchObject({ reason: "Changement de poste", before: { staffRole: "SUPPORT" }, after: { staffRole: "FINANCE" } });
    // Les permissions suivent immédiatement le nouveau rôle (calculées côté serveur à chaque appel).
    expect(env.m.adminOrderList(env.login("support@nakul.test")).ok).toBe(true);
    expect(env.m.adminPayments(env.login("support@nakul.test")).ok).toBe(true);
    expect(env.m.adminSellers(env.login("support@nakul.test"))).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });

  it("révocation : sessions coupées, connexion refusée, restauration possible ; on ne peut pas se révoquer soi-même", () => {
    const env = setup();
    const admin = env.login("admin@nakul.test");
    const mod = env.login("moderateur@nakul.test");
    get(env.m.adminSetStaff(admin, mod.id, { disabled: true, reason: "Départ de l'équipe" }));
    expect(env.m.authenticate(undefined)).toBeNull();
    expect(env.m.login("moderateur@nakul.test", DEV_PASSWORD)).toMatchObject({ ok: false });
    expect(env.m.adminCatalog(mod)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.audit.some((e) => e.action === "STAFF_REVOKED")).toBe(true);
    get(env.m.adminSetStaff(admin, mod.id, { disabled: false, reason: "Retour dans l'équipe" }));
    expect(env.m.login("moderateur@nakul.test", DEV_PASSWORD).ok).toBe(true);
    // Un second super administrateur peut être rétrogradé, pas le dernier.
    const other = env.m.createUser("deux@nakul.test", DEV_PASSWORD, "Deux", "ADMIN", "SUPER_ADMIN");
    get(env.m.adminSetStaff(admin, other.id, { staffRole: "AUDITOR", reason: "Réorganisation" }));
    const second = env.m.createUser("trois@nakul.test", DEV_PASSWORD, "Trois", "ADMIN", "SUPER_ADMIN");
    const third = env.login("trois@nakul.test");
    get(env.m.adminSetStaff(third, admin.id, { staffRole: "OPERATIONS", reason: "Réorganisation" }));
    expect(env.m.adminSetStaff(third, second.id, { staffRole: "OPERATIONS", reason: "Moi-même" })).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const last = env.m.createUser("quatre@nakul.test", DEV_PASSWORD, "Quatre", "ADMIN", "SUPER_ADMIN");
    get(env.m.adminSetStaff(third, last.id, { staffRole: "AUDITOR", reason: "Test" }));
    expect(env.m.adminSetStaff(env.login("trois@nakul.test"), env.login("trois@nakul.test").id, { disabled: true, reason: "x yz" })).toMatchObject({ ok: false });
  });
});
