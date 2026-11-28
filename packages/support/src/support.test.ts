import { describe, expect, it } from "vitest";
import {
  InMemoryAttachmentStore, SUPPORT_PERMS, SupportCenter,
  type OrderFacts, type OpsReport, type Viewer,
} from "./index.js";

const T0 = Date.UTC(2026, 9, 15, 8);
const CUSTOMER: Viewer = { id: "buy1", kind: "CUSTOMER", name: "Awa" };
const SELLER: Viewer = { id: "sel1", kind: "SELLER", name: "Vendeur", storeId: "st1" };
const staff = (perms: string[], id = "sup1"): Viewer => ({ id, kind: "STAFF", name: "Agent", permissions: perms });
const FULL = staff([SUPPORT_PERMS.view, SUPPORT_PERMS.handle, SUPPORT_PERMS.customerData, SUPPORT_PERMS.finance, SUPPORT_PERMS.articles]);
const READONLY = staff([SUPPORT_PERMS.view]);
const OTHER_STAFF = staff([SUPPORT_PERMS.view, SUPPORT_PERMS.handle, SUPPORT_PERMS.finance], "sup2");

const ORDER: OrderFacts = {
  orderId: "ord1", buyerId: "buy1", buyerName: "Awa", totalMinor: 250_000, currency: "XOF", paymentStatus: "SUCCEEDED", createdAt: T0 - 1000,
  stores: [{ id: "st1", name: "Boutique 1" }],
  parcels: [{ id: "so1", storeId: "st1", state: "IN_TRANSIT" }],
};

function setup(overrides: Partial<{ orderExists: boolean; ops: OpsReport[] }> = {}) {
  let now = T0;
  const ops: OpsReport[] = overrides.ops ?? [];
  const store = new InMemoryAttachmentStore();
  const center = new SupportCenter({
    now: () => now,
    orderFacts: (_v, id) => (id === "ord1" && overrides.orderExists !== false ? ORDER : null),
    attachments: store,
    ops: (r) => ops.push(r),
    seedHelp: true,
  });
  return { center, ops, advance: (ms: number) => (now += ms), now: () => now };
}

const png = (n = 20): Uint8Array => { const b = new Uint8Array(n); b[0] = 0x89; b[1] = 0x50; b[2] = 0x4e; b[3] = 0x47; return b; };
const open = (c: SupportCenter, input: Partial<Parameters<SupportCenter["create"]>[1]> = {}) =>
  c.create(CUSTOMER, { categoryId: "ITEM_DAMAGED", subject: "Article cassé", description: "L'article est arrivé cassé.", orderId: "ord1", ...input });

describe("création de dossier", () => {
  it("ouvre un dossier rattaché à la commande (faits relus, jamais copiés)", () => {
    const { center } = setup();
    const r = open(center);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.ticket.storeId).toBe("st1");
    expect(r.value.ticket.priority).toBe("HIGH"); // montant ≥ seuil quatre yeux
    expect(r.value.ticket.status).toBe("OPEN");
    expect(r.value.ticket.messages).toHaveLength(1);
  });

  it("refuse une catégorie exigeant une commande sans commande", () => {
    const { center } = setup();
    const r = center.create(CUSTOMER, { categoryId: "ITEM_DAMAGED", subject: "Article cassé", description: "desc assez longue" });
    expect(r.ok).toBe(false);
  });

  it("refuse une commande inexistante ou d'autrui", () => {
    const { center } = setup({ orderExists: false });
    expect(open(center).ok).toBe(false);
  });

  it("dédoublonne un dossier ouvert identique dans la fenêtre", () => {
    const { center } = setup();
    const a = open(center); const b = open(center);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) { expect(b.value.deduped).toBe(true); expect(b.value.ticket.id).toBe(a.value.ticket.id); }
  });

  it("est idempotent sur la clé fournie par le client", () => {
    const { center } = setup();
    const a = open(center, { idempotencyKey: "k1", categoryId: "ORDER_CANCELLED" });
    const b = open(center, { idempotencyKey: "k1", categoryId: "ORDER_CANCELLED" });
    if (!a.ok || !b.ok) throw new Error("création");
    expect(b.value.ticket.id).toBe(a.value.ticket.id);
  });

  it("catégorie sensible : priorité URGENT et signalement au centre d'opérations", () => {
    const { center, ops } = setup();
    const r = center.create(CUSTOMER, { categoryId: "ACCOUNT_COMPROMISED", subject: "Connexion suspecte", description: "Un accès inconnu vu ce matin.", });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.ticket.priority).toBe("URGENT");
    expect(r.value.ticket.sensitive).toBe(true);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.kind).toBe("SECURITY_REPORT");
  });

  it("un vendeur ne peut pas ouvrir de dossier", () => {
    const { center } = setup();
    expect(center.create(SELLER, { categoryId: "ORDER_CANCELLED", subject: "test", description: "desc assez longue" }).ok).toBe(false);
  });
});

describe("pièces jointes", () => {
  it("accepte une image PNG valide et sert le contenu", () => {
    const { center } = setup();
    const r = open(center, { attachments: [{ filename: "photo.png", mime: "image/png", bytes: png() }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const meta = r.value.ticket.attachments[0]!;
    const served = center.getAttachment(CUSTOMER, r.value.ticket.id, meta.id);
    expect(served.ok).toBe(true);
  });

  it("rejette un fichier dont le contenu ne correspond pas au type déclaré", () => {
    const { center } = setup();
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]); // en-tête exécutable
    const r = open(center, { attachments: [{ filename: "x.png", mime: "image/png", bytes: exe }] });
    expect(r.ok).toBe(false);
  });

  it("rejette un type non autorisé", () => {
    const { center } = setup();
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    expect(open(center, { attachments: [{ filename: "a.zip", mime: "application/zip", bytes: zip }] }).ok).toBe(false);
  });
});

describe("accès", () => {
  it("le client ne voit que ses dossiers, le vendeur ceux de sa boutique", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    expect(center.get(CUSTOMER, id).ok).toBe(true);
    expect(center.get(SELLER, id).ok).toBe(true);
    expect(center.get({ id: "buy2", kind: "CUSTOMER", name: "Autre" }, id).ok).toBe(false);
  });

  it("masque les messages internes aux parties", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    center.addMessage(FULL, id, { body: "note interne", visibility: "INTERNAL" });
    const asClient = center.get(CUSTOMER, id);
    const asStaff = center.get(FULL, id);
    if (!asClient.ok || !asStaff.ok) throw new Error("get");
    expect(asClient.value.detail.messages.some((m) => m.body === "note interne")).toBe(false);
    expect(asStaff.value.detail.messages.some((m) => m.body === "note interne")).toBe(true);
  });

  it("restreint un dossier sensible au personnel habilité aux données client", () => {
    const { center } = setup();
    const r = center.create(CUSTOMER, { categoryId: "ACCOUNT_COMPROMISED", subject: "Accès suspect", description: "Connexion inconnue repérée." });
    if (!r.ok) throw new Error("create");
    expect(center.get(READONLY, r.value.ticket.id).ok).toBe(false);
    expect(center.get(FULL, r.value.ticket.id).ok).toBe(true);
  });
});

describe("cycle de vie et SLA", () => {
  it("journalise les transitions et horodate la première réponse", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    expect(center.transition(FULL, id, "START_TRIAGE").ok).toBe(true);
    const w = center.transition(FULL, id, "REQUEST_CUSTOMER", { message: "Pouvez-vous préciser ?" });
    expect(w.ok).toBe(true);
    if (!w.ok) return;
    expect(w.value.status).toBe("WAITING_CUSTOMER");
    expect(w.value.firstResponseAt).not.toBeNull();
    expect(center.transition(CUSTOMER, id, "PARTY_REPLIED", { message: "Voici les détails." }).ok).toBe(true);
  });

  it("exige un message pour une demande de précision", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    expect(center.transition(FULL, r.value.ticket.id, "REQUEST_CUSTOMER").ok).toBe(false);
  });

  it("suspend l'horloge SLA pendant l'attente d'une partie", () => {
    const { center, advance } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    center.transition(FULL, id, "REQUEST_CUSTOMER", { message: "?" });
    advance(30 * 24 * 3_600_000); // un mois d'attente
    const before = center.get(FULL, id);
    if (!before.ok) throw new Error("get");
    expect(before.value.detail.resolutionBreached).toBe(false);
  });

  it("interdit une transition hors du cycle autorisé", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    // CLOSE n'est possible que depuis RESOLVED.
    expect(center.transition(FULL, r.value.ticket.id, "CLOSE").ok).toBe(false);
  });
});

describe("escalade et décisions", () => {
  it("escalade avec motif et transmet un litige grave aux opérations", () => {
    const { center, ops } = setup();
    const r = center.create(CUSTOMER, { categoryId: "FRAUD_SUSPECTED", subject: "Fraude vendeur", description: "Le vendeur encaisse sans livrer.", orderId: "ord1" });
    if (!r.ok) throw new Error("create");
    const before = ops.length;
    const e = center.escalate(FULL, r.value.ticket.id, { reason: "Escalade supervision", to: "SUPERVISION" });
    expect(e.ok).toBe(true);
    if (e.ok) expect(e.value.escalation?.level).toBe(1);
    expect(ops.length).toBeGreaterThan(before);
  });

  it("exécution financière toujours séparée et jamais automatique", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    const d = center.recordDecision(FULL, id, { type: "REFUND_PARTIAL", rationale: "Article endommagé", refundMinor: 20_000 });
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    const decision = d.value.decisions[0]!;
    expect(decision.execution.mode).toBe("MANUAL");
    expect(decision.execution.status).toBe("PENDING");
    expect(decision.execution.reference).toBeNull();
    expect(center.recordExecution(FULL, id, decision.id, "REF-2026-1").ok).toBe(true);
  });

  it("double validation au-dessus du seuil, par une autre personne", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    const d = center.recordDecision(FULL, id, { type: "REFUND_FULL", rationale: "Perte totale", refundMinor: 250_000 });
    if (!d.ok) throw new Error("decision");
    const dec = d.value.decisions[0]!;
    expect(dec.requiresApproval).toBe(true);
    expect(center.approveDecision(FULL, id, dec.id).ok).toBe(false); // même personne
    expect(center.approveDecision(OTHER_STAFF, id, dec.id).ok).toBe(true);
    // sans validation, pas d'exécution
    const r2 = open(center, { idempotencyKey: "z", categoryId: "ORDER_CANCELLED" });
    if (!r2.ok) return;
    const d2 = center.recordDecision(FULL, r2.value.ticket.id, { type: "REFUND_FULL", rationale: "x", refundMinor: 200_000 });
    if (!d2.ok) return;
    expect(center.recordExecution(FULL, r2.value.ticket.id, d2.value.decisions[0]!.id, "REF").ok).toBe(false);
  });

  it("refuse une décision de remboursement au personnel sans permission financière", () => {
    const { center } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const noFinance = staff([SUPPORT_PERMS.view, SUPPORT_PERMS.handle, SUPPORT_PERMS.customerData]);
    expect(center.recordDecision(noFinance, r.value.ticket.id, { type: "REFUND_PARTIAL", rationale: "test", refundMinor: 1000 }).ok).toBe(false);
  });
});

describe("réouverture", () => {
  it("le client peut rouvrir dans la fenêtre, une seule fois", () => {
    const { center, advance } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    center.transition(FULL, id, "START_REVIEW");
    center.transition(FULL, id, "RESOLVE", { message: "Résolu." });
    expect(center.reopen(CUSTOMER, id, "Toujours cassé").ok).toBe(true);
    center.transition(FULL, id, "RESOLVE", { message: "Résolu à nouveau." });
    expect(center.reopen(CUSTOMER, id, "Encore").ok).toBe(false); // quota atteint
    void advance;
  });

  it("refuse la réouverture hors délai", () => {
    const { center, advance } = setup();
    const r = open(center);
    if (!r.ok) throw new Error("create");
    const id = r.value.ticket.id;
    center.transition(FULL, id, "START_REVIEW");
    center.transition(FULL, id, "RESOLVE", { message: "Résolu." });
    advance(8 * 24 * 3_600_000);
    expect(center.reopen(CUSTOMER, id, "Trop tard").ok).toBe(false);
  });
});

describe("statistiques", () => {
  it("renvoie une médiane nulle sans échantillon et compte les dossiers", () => {
    const { center } = setup();
    const empty = center.stats(FULL);
    expect(empty.ok && empty.value.medianFirstResponseMs).toBeNull();
    open(center);
    const s = center.stats(FULL);
    expect(s.ok && s.value.open).toBe(1);
    expect(s.ok && s.value.byGroup.ORDER).toBe(1);
  });

  it("refuse les statistiques sans permission de lecture", () => {
    const { center } = setup();
    expect(center.stats({ id: "x", kind: "CUSTOMER", name: "x" }).ok).toBe(false);
  });
});

describe("centre d'aide", () => {
  it("expose des articles publics et permet au personnel d'en gérer", () => {
    const { center } = setup();
    expect(center.help.list({ publicView: true }).length).toBeGreaterThan(0);
    const up = center.help.upsert({ slug: "mon-article", title: "Mon article", group: "ORDER", summary: "Résumé", body: "Contenu suffisamment long pour être accepté." }, FULL);
    expect(up.ok).toBe(true);
    if (up.ok) expect(center.help.setPublished(up.value.id, false, FULL).ok).toBe(true);
  });
});
