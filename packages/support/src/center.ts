import { issueCategory, type IssueCategory } from "./categories.js";
import type { IssueGroup } from "./types.js";
import type { SupportAssistant } from "./assistant.js";
import { rulesAssistant } from "./assistant.js";
import { HelpCenter } from "./help.js";
import { applyTransition, canReopen, deadlinesFor, resolvePriority, TRANSITIONS, type TicketAction } from "./lifecycle.js";
import {
  DEFAULT_SUPPORT_CONFIG, fail, isClosedStatus, ok, STATUS_LABEL, SUPPORT_PERMS,
  type Actor, type AttachmentMeta, type Decision, type DecisionType, type Message, type Participant,
  type Priority, type SlaConfig, type SupportResult, type Ticket, type TicketEvent, type TicketEventKind,
  type TicketStatus, type TicketType, type Viewer, type Visibility,
} from "./types.js";

/** Dossiers dépassant ce montant : décision de remboursement à double validation. */

// ────────────────────────────────────────────────────────────────────────────
// Ports (branchements fournis par la couche API — source de vérité des faits)
// ────────────────────────────────────────────────────────────────────────────

/** Faits d'une commande, LUS EN DIRECT dans le noyau marketplace. Aucune copie n'est conservée. */
export interface OrderFacts {
  readonly orderId: string;
  readonly buyerId: string;
  readonly buyerName: string;
  readonly totalMinor: number;
  readonly currency: string;
  readonly paymentStatus: string;
  readonly createdAt: number;
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  readonly parcels: readonly { readonly id: string; readonly storeId: string; readonly state: string }[];
}

export interface AttachmentStore {
  put(input: { ticketId: string; filename: string; mime: string; bytes: Uint8Array; uploadedBy: Actor; at: number }): { ref: string; digest: string; digestAlgo: string };
  get(ref: string): { mime: string; bytes: Uint8Array } | null;
}

export interface OpsReport {
  readonly source: "MANUAL" | "DISPUTE";
  readonly sourceId: string;
  readonly kind: string;
  readonly detail: string;
  readonly orderId?: string;
  readonly amountMinor: number;
}

export interface SupportAudit {
  actorId: string;
  actorName: string;
  action: string;
  subject: string;
  detail?: string;
}

export interface SupportDeps {
  /** Horloge (ms). Défaut : `Date.now`. */
  now?: () => number;
  config?: Partial<SlaConfig>;
  /** Lecture des faits d'une commande ; renvoie null si absente ou non accessible au lecteur. */
  orderFacts: (viewer: Viewer, orderId: string) => OrderFacts | null;
  attachments?: AttachmentStore;
  /** Signalement au centre d'opérations (dossiers sensibles, litiges graves). */
  ops?: (r: OpsReport) => void;
  /** Journal d'audit chaîné (actions du personnel). */
  audit?: (e: SupportAudit) => void;
  /** Projection dans le modèle de réclamation historique (compatibilité des vues admin/vendeur). */
  legacyClaim?: (viewer: Viewer, sellerOrderId: string, reason: string) => string | null;
  /** Moteur de suggestion (règles locales par défaut). */
  assistant?: SupportAssistant;
  help?: HelpCenter;
  seedHelp?: boolean;
}

// ────────────────────────────────────────────────────────────────────────────
// Pièces jointes : validation stricte (type réel vérifié, taille, nombre)
// ────────────────────────────────────────────────────────────────────────────

const MAGIC: Array<{ mime: string; test: (b: Uint8Array) => boolean }> = [
  { mime: "image/png", test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/jpeg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/webp", test: (b) => b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  { mime: "image/gif", test: (b) => b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 },
  { mime: "application/pdf", test: (b) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  { mime: "text/plain", test: (b) => b.length > 0 && !b.includes(0) },
];

const detectMime = (bytes: Uint8Array): string | null => MAGIC.find((m) => m.test(bytes))?.mime ?? null;
const CAPTION_MIME = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/;

/** Magasin en mémoire. Adapté au mode actuel (aucun stockage objet n'est branché) ; jamais durable. */
export class InMemoryAttachmentStore implements AttachmentStore {
  private readonly blobs = new Map<string, { mime: string; bytes: Uint8Array; digest: string }>();
  private seq = 0;
  put(input: { ticketId: string; filename: string; mime: string; bytes: Uint8Array }): { ref: string; digest: string; digestAlgo: string } {
    const ref = `att_${(++this.seq).toString(36)}${input.ticketId.slice(-4)}`;
    // Empreinte légère (FNV-1a 32 bits) : sert à repérer un doublon de contenu, pas de valeur cryptographique.
    let h = 0x811c9dc5;
    for (let i = 0; i < input.bytes.length; i++) { h ^= input.bytes[i]!; h = Math.imul(h, 0x01000193); }
    const digest = (h >>> 0).toString(16).padStart(8, "0");
    this.blobs.set(ref, { mime: input.mime, bytes: input.bytes, digest });
    return { ref, digest, digestAlgo: "fnv1a32" };
  }
  get(ref: string): { mime: string; bytes: Uint8Array } | null {
    const b = this.blobs.get(ref);
    return b ? { mime: b.mime, bytes: b.bytes } : null;
  }
}

export interface AttachmentInput { readonly filename: string; readonly mime: string; readonly bytes: Uint8Array }

// ────────────────────────────────────────────────────────────────────────────
// Entrées / sorties publiques
// ────────────────────────────────────────────────────────────────────────────

export interface CreateTicketInput {
  readonly categoryId: string;
  readonly subject: string;
  readonly description: string;
  readonly orderId?: string | null;
  readonly parcelId?: string | null;
  readonly type?: TicketType;
  readonly attachments?: readonly AttachmentInput[];
  readonly idempotencyKey?: string | null;
}

export interface TicketFilter {
  readonly status?: TicketStatus;
  readonly group?: IssueGroup;
  readonly priority?: Priority;
  readonly assigneeId?: string | null;
  readonly storeId?: string;
  readonly q?: string;
  readonly openOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

/** Vue résumée d'un dossier (listes). */
export interface TicketSummary {
  readonly id: string;
  readonly type: TicketType;
  readonly subject: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly group: IssueGroup;
  readonly status: TicketStatus;
  readonly statusLabel: string;
  readonly priority: Priority;
  readonly sensitive: boolean;
  readonly authorName: string;
  readonly storeName: string | null;
  readonly orderId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly firstResponseAt: number | null;
  readonly resolutionRemainingMs: number;
  readonly resolutionBreached: boolean;
  readonly assigneeName: string | null;
  readonly lastPublicMessageAt: number | null;
}

export interface TicketDetail extends TicketSummary {
  readonly description: string;
  readonly uniqueCode: string;
  readonly assignee: { id: string; name: string } | null;
  readonly participants: readonly Participant[];
  readonly messages: readonly (Message & { readonly authorName: string })[];
  readonly events: readonly TicketEvent[];
  readonly attachments: readonly AttachmentMeta[];
  readonly decisions: readonly Decision[];
  /** Faits de la commande, lus en direct (jamais stockés). Null si non accessible. */
  readonly order: OrderFacts | null;
  readonly canReopen: boolean;
  readonly reopenWindowRemainingMs: number;
  /** Actions disponibles pour ce lecteur (calculées côté serveur). */
  readonly actions: readonly { readonly action: TicketAction; readonly label: string; readonly requiresMessage: boolean; readonly requiresReason: boolean }[];
}

export interface DecisionInput {
  readonly type: DecisionType;
  readonly rationale: string;
  readonly reviewed?: readonly string[];
  readonly refundMinor?: number;
  readonly confirmation?: "REQUIRED" | "NONE";
}

export interface Stats {
  readonly open: number;
  readonly byStatus: Record<TicketStatus, number>;
  readonly byPriority: Record<Priority, number>;
  readonly byGroup: Record<IssueGroup, number>;
  readonly sensitive: number;
  readonly firstResponseBreached: number;
  readonly resolutionBreached: number;
  readonly awaitingStaff: number;
  readonly unassigned: number;
  /** Délai médian de première réponse (ms) sur les dossiers répondus ; null si aucun échantillon. */
  readonly medianFirstResponseMs: number | null;
  readonly generatedAt: number;
}

// ────────────────────────────────────────────────────────────────────────────
// Utilitaires
// ────────────────────────────────────────────────────────────────────────────

const OPEN: readonly TicketStatus[] = ["OPEN", "TRIAGE", "ASSIGNED", "WAITING_CUSTOMER", "WAITING_SELLER", "WAITING_LOGISTICS", "UNDER_REVIEW", "ESCALATED", "RESOLUTION_PROPOSED", "REOPENED"];
const has = (v: Viewer, p: string): boolean => v.kind === "STAFF" && (v.permissions ?? []).includes(p);
const sameId = (a: string | null | undefined, b: string | null | undefined): boolean => a !== null && a !== undefined && a === b;

export const ticketTypeOf = (c: IssueCategory, requested?: TicketType): TicketType => requested ?? c.type;

// ────────────────────────────────────────────────────────────────────────────
// Centre de support
// ────────────────────────────────────────────────────────────────────────────

export class SupportCenter {
  private readonly cfg: SlaConfig;
  private readonly now: () => number;
  private readonly tickets = new Map<string, Ticket>();
  private readonly byIdempotency = new Map<string, string>();
  private readonly codes = new Set<string>();
  private readonly store: AttachmentStore;
  private readonly assistant: SupportAssistant;
  readonly help: HelpCenter;
  private seq = 0;

  constructor(private readonly deps: SupportDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.cfg = { ...DEFAULT_SUPPORT_CONFIG, ...(deps.config ?? {}) };
    this.store = deps.attachments ?? new InMemoryAttachmentStore();
    this.assistant = deps.assistant ?? rulesAssistant;
    this.help = deps.help ?? new HelpCenter(deps.seedHelp ?? true, this.now);
  }

  private nextCode(): string {
    for (;;) {
      const n = ++this.seq;
      const code = `ND-${(100000 + n * 7).toString(36).toUpperCase().padStart(6, "0").slice(-6)}`;
      if (!this.codes.has(code)) { this.codes.add(code); return code; }
    }
  }
  private nextId(prefix: string): string { return `${prefix}_${(++this.seq).toString(36)}${this.now().toString(36).slice(-4)}`; }
  private actor(viewer: Viewer): Actor { return { id: viewer.id, kind: viewer.kind, name: viewer.name }; }

  private categoryOf(id: string): SupportResult<IssueCategory> {
    const c = issueCategory(id);
    return c ? ok(c) : fail("INVALID_INPUT", "Catégorie de problème inconnue.");
  }

  // ── Contrôle d'accès ──────────────────────────────────────────────────────

  /** Un lecteur peut-il voir le dossier ? (STAFF = permissions ; CLIENT = auteur ; VENDEUR = sa boutique). */
  canView(viewer: Viewer, t: Ticket): boolean {
    if (viewer.kind === "STAFF") {
      if (!has(viewer, SUPPORT_PERMS.view)) return false;
      if (t.sensitive && !has(viewer, SUPPORT_PERMS.customerData)) return false;
      return true;
    }
    if (viewer.kind === "CUSTOMER") return sameId(t.author.id, viewer.id);
    if (viewer.kind === "SELLER") return t.storeId !== null && sameId(t.storeId, viewer.storeId ?? null) && !t.sensitive;
    return false;
  }

  /** Les messages internes ne sont jamais visibles d'un client ou d'un vendeur. */
  private canSeeInternal(viewer: Viewer): boolean { return viewer.kind === "STAFF"; }

  private canHandle(viewer: Viewer): boolean { return viewer.kind === "STAFF" && has(viewer, SUPPORT_PERMS.handle); }

  // ── Création ──────────────────────────────────────────────────────────────

  create(viewer: Viewer, input: CreateTicketInput): SupportResult<{ ticket: Ticket; deduped: boolean }> {
    if (viewer.kind === "STAFF" && !this.canHandle(viewer)) return fail("FORBIDDEN", "Votre rôle ne permet pas d'ouvrir un dossier au nom d'un client.");
    if (viewer.kind === "SELLER") return fail("FORBIDDEN", "Un vendeur ne peut pas ouvrir de dossier : répondez au dossier existant.");

    const cat = this.categoryOf(input.categoryId);
    if (!cat.ok) return cat;

    const key = input.idempotencyKey?.trim() || null;
    if (key) {
      const prior = this.byIdempotency.get(key);
      if (prior) { const t = this.tickets.get(prior); if (t) return ok({ ticket: t, deduped: true }); }
    }

    const subject = input.subject.trim();
    if (subject.length < 3 || subject.length > 140) return fail("INVALID_INPUT", "Objet : 3 à 140 caractères.");
    const description = input.description.trim();
    if (description.length < 10 || description.length > this.cfg.maxDescriptionChars) {
      return fail("INVALID_INPUT", `Description : 10 à ${this.cfg.maxDescriptionChars} caractères.`);
    }

    // Faits de commande relus en direct : le dossier ne conserve que des références.
    let order: OrderFacts | null = null;
    const orderId = input.orderId?.trim() || null;
    if (orderId) {
      order = this.deps.orderFacts(viewer, orderId);
      if (!order) return fail("NOT_FOUND", "Commande introuvable.");
    } else if (cat.value.requiresOrder) {
      return fail("INVALID_INPUT", "Cette catégorie exige de préciser une commande.");
    }

    let parcelIds: string[] = [];
    let storeId: string | null = null;
    let storeName: string | null = null;
    if (order) {
      const pid = input.parcelId?.trim() || null;
      if (pid) {
        const p = order.parcels.find((x) => x.id === pid);
        if (!p) return fail("INVALID_INPUT", "Colis inconnu pour cette commande.");
        parcelIds = [p.id];
        storeId = p.storeId;
        storeName = order.stores.find((s) => s.id === p.storeId)?.name ?? null;
      } else {
        parcelIds = order.parcels.map((p) => p.id);
        if (order.parcels.length === 1) {
          storeId = order.parcels[0]!.storeId;
          storeName = order.stores.find((s) => s.id === storeId)?.name ?? null;
        }
      }
    }

    // Dédoublonnage : un dossier ouvert quasi identique est renvoyé plutôt que dupliqué.
    const now = this.now();
    const duplicate = [...this.tickets.values()].find((t) =>
      sameId(t.author.id, viewer.id) && t.category === cat.value.id && sameId(t.orderId, orderId) &&
      OPEN.includes(t.status) && now - t.createdAt <= this.cfg.dedupWindowMs);
    if (duplicate) return ok({ ticket: duplicate, deduped: true });

    const priority = resolvePriority({ category: cat.value, ...(order ? { amountMinor: order.totalMinor } : {}), securitySensitive: cat.value.sensitive }, this.cfg);
    const type = ticketTypeOf(cat.value, input.type);
    const id = this.nextId("tkt");
    const uniqueCode = this.nextCode();
    const author = this.actor(viewer);

    const attachments = this.acceptAttachments(id, null, viewer, input.attachments, []);
    if (!attachments.ok) return attachments;

    const participants: Participant[] = [{ kind: viewer.kind, id: viewer.id, ...(viewer.storeId ? { storeId: viewer.storeId } : {}), name: viewer.name, addedAt: now }];
    const description_message: Message = { id: this.nextId("msg"), author, visibility: "PUBLIC", body: description, attachmentIds: attachments.value.map((a) => a.id), createdAt: now };
    const events: TicketEvent[] = [this.event("CREATED", author, "PUBLIC", `Dossier créé : ${cat.value.label}`, { category: cat.value.id })];

    const ticket: Ticket = {
      id, type, category: cat.value.id, group: cat.value.group, subject, description,
      status: "OPEN", priority, sensitive: cat.value.sensitive, author,
      orderId, parcelIds, storeId, storeName, participants,
      assignee: null, escalation: null,
      messages: [description_message], events, attachments: attachments.value as AttachmentMeta[], decisions: [],
      opsCaseId: null, legacyClaimId: null, idempotencyKey: key,
      createdAt: now, updatedAt: now, firstResponseAt: null, closedAt: null, closedReason: null, reopenCount: 0, pausedMs: 0, waitingSince: null,
    };
    this.tickets.set(id, ticket);
    if (key) this.byIdempotency.set(key, id);

    // Projection historique : la vue admin/vendeur existante continue de fonctionner.
    if (type === "CLAIM" && this.deps.legacyClaim && parcelIds.length === 1) {
      const legacyId = this.deps.legacyClaim(viewer, parcelIds[0]!, `${cat.value.label} — ${subject}`);
      if (legacyId) { (ticket as { legacyClaimId: string | null }).legacyClaimId = legacyId; }
    }

    // Dossier sensible : signalement immédiat au centre d'opérations (fraude, sécurité du compte).
    if (cat.value.sensitive && this.deps.ops) {
      this.deps.ops({ source: "DISPUTE", sourceId: `support:${id}`, kind: "SECURITY_REPORT", detail: `Dossier sensible ${uniqueCode} (${cat.value.label}) : ${subject}`, ...(orderId ? { orderId } : {}), amountMinor: order?.totalMinor ?? 0 });
      this.appendEvent(ticket, "OPS_CASE_LINKED", null, "INTERNAL", `Signalé au centre d'opérations (${cat.value.label})`);
    }

    this.audit(viewer, "SUPPORT_TICKET_OPENED", id, `${cat.value.id} / ${priority}`);
    return ok({ ticket, deduped: false });
  }

  // ── Lecture ───────────────────────────────────────────────────────────────

  get(viewer: Viewer, id: string): SupportResult<{ ticket: Ticket; detail: TicketDetail }> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canView(viewer, t)) return fail("NOT_FOUND", "Dossier introuvable.");
    return ok({ ticket: t, detail: this.detail(viewer, t) });
  }

  list(viewer: Viewer, filter: TicketFilter = {}): TicketSummary[] {
    const now = this.now();
    const q = filter.q?.trim().toLowerCase();
    let rows = [...this.tickets.values()].filter((t) => this.canView(viewer, t));
    if (filter.status) rows = rows.filter((t) => t.status === filter.status);
    else if (filter.openOnly) rows = rows.filter((t) => OPEN.includes(t.status));
    if (filter.group) rows = rows.filter((t) => t.group === filter.group);
    if (filter.priority) rows = rows.filter((t) => t.priority === filter.priority);
    if (filter.storeId) rows = rows.filter((t) => sameId(t.storeId, filter.storeId));
    if (filter.assigneeId === null) rows = rows.filter((t) => t.assignee === null);
    else if (filter.assigneeId) rows = rows.filter((t) => sameId(t.assignee?.id, filter.assigneeId));
    if (q) rows = rows.filter((t) => `${t.id} ${t.subject} ${t.category} ${t.orderId ?? ""} ${t.author.name}`.toLowerCase().includes(q));
    rows.sort((a, b) => b.updatedAt - a.updatedAt);
    const offset = Math.max(filter.offset ?? 0, 0);
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    return rows.slice(offset, offset + limit).map((t) => this.summary(viewer, t, now));
  }

  /** File de travail du personnel : priorité puis échéance la plus proche, hors dossiers fermés. */
  queue(viewer: Viewer, filter: Omit<TicketFilter, "openOnly"> = {}): TicketSummary[] {
    if (!this.canHandle(viewer)) return [];
    const now = this.now();
    const rows = [...this.tickets.values()]
      .filter((t) => this.canView(viewer, t) && OPEN.includes(t.status))
      .filter((t) => (filter.priority ? t.priority === filter.priority : true))
      .filter((t) => (filter.group ? t.group === filter.group : true))
      .filter((t) => (filter.assigneeId === null ? t.assignee === null : filter.assigneeId ? sameId(t.assignee?.id, filter.assigneeId) : true))
      .filter((t) => (filter.storeId ? sameId(t.storeId, filter.storeId) : true))
      .filter((t) => { const q = filter.q?.trim().toLowerCase(); return !q || `${t.id} ${t.subject} ${t.orderId ?? ""}`.toLowerCase().includes(q); });
    const rank: Record<Priority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
    rows.sort((a, b) => {
      // Les dossiers qui attendent une réponse de notre part passent avant ceux qui attendent une partie.
      const ae = a.status.startsWith("WAITING_") ? 1 : 0;
      const be = b.status.startsWith("WAITING_") ? 1 : 0;
      return ae - be || rank[a.priority] - rank[b.priority] || deadlinesFor(a, this.cfg, now).resolutionDueAt - deadlinesFor(b, this.cfg, now).resolutionDueAt;
    });
    const offset = Math.max(filter.offset ?? 0, 0);
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
    return rows.slice(offset, offset + limit).map((t) => this.summary(viewer, t, now));
  }

  stats(viewer: Viewer, scope: { storeId?: string } = {}): SupportResult<Stats> {
    if (!has(viewer, SUPPORT_PERMS.view)) return fail("FORBIDDEN", "Permission insuffisante.");
    const now = this.now();
    const byStatus = Object.fromEntries((["OPEN", "TRIAGE", "ASSIGNED", "WAITING_CUSTOMER", "WAITING_SELLER", "WAITING_LOGISTICS", "UNDER_REVIEW", "ESCALATED", "RESOLUTION_PROPOSED", "RESOLVED", "CLOSED", "REOPENED"] as TicketStatus[]).map((s) => [s, 0])) as Record<TicketStatus, number>;
    const byPriority: Record<Priority, number> = { LOW: 0, NORMAL: 0, HIGH: 0, URGENT: 0 };
    const byGroup: Record<IssueGroup, number> = { ORDER: 0, PAYMENT: 0, DELIVERY: 0, SELLER: 0, ACCOUNT: 0 };
    let open = 0, sensitive = 0, firstResponseBreached = 0, resolutionBreached = 0, awaitingStaff = 0, unassigned = 0;
    const responded: number[] = [];
    const inc = <K extends string>(r: Record<K, number>, k: K): void => { r[k] = r[k] + 1; };
    for (const t of [...this.tickets.values()].filter((x) => this.canView(viewer, x)).filter((x) => (scope.storeId ? sameId(x.storeId, scope.storeId) : true))) {
      inc(byStatus, t.status);
      if (isClosedStatus(t.status)) continue;
      open++;
      inc(byPriority, t.priority);
      inc(byGroup, t.group);
      if (t.sensitive) sensitive++;
      if (t.assignee === null) unassigned++;
      if (!t.status.startsWith("WAITING_")) awaitingStaff++;
      const d = deadlinesFor(t, this.cfg, now);
      if (d.firstResponseBreached) firstResponseBreached++;
      if (d.resolutionBreached) resolutionBreached++;
      if (t.firstResponseAt !== null) responded.push(t.firstResponseAt - t.createdAt);
    }
    responded.sort((a, b) => a - b);
    const median = responded.length ? (responded.length % 2 ? responded[(responded.length - 1) / 2]! : Math.round((responded[responded.length / 2 - 1]! + responded[responded.length / 2]!) / 2)) : null;
    return ok({ open, byStatus, byPriority, byGroup, sensitive, firstResponseBreached, resolutionBreached, awaitingStaff, unassigned, medianFirstResponseMs: median, generatedAt: now });
  }

  // ── Messagerie ────────────────────────────────────────────────────────────

  addMessage(viewer: Viewer, id: string, input: { body: string; visibility?: Visibility; attachments?: readonly AttachmentInput[] }): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canView(viewer, t)) return fail("NOT_FOUND", "Dossier introuvable.");

    const body = input.body.trim();
    const visibility: Visibility = input.visibility === "INTERNAL" && this.canSeeInternal(viewer) ? "INTERNAL" : "PUBLIC";
    if (body.length === 0 && !(input.attachments?.length)) return fail("INVALID_INPUT", "Message vide.");
    if (body.length > this.cfg.maxMessageChars) return fail("INVALID_INPUT", `Message trop long (${this.cfg.maxMessageChars} caractères max).`);
    if (isClosedStatus(t.status) && viewer.kind !== "STAFF") return fail("CONFLICT", "Dossier clos : rouvrez-le pour poursuivre.");

    const now = this.now();
    const author = this.actor(viewer);
    const attachments = this.acceptAttachments(t.id, null, viewer, input.attachments, t.attachments);
    if (!attachments.ok) return attachments;

    const msg: Message = { id: this.nextId("msg"), author, visibility, body, attachmentIds: attachments.value.map((a) => a.id), createdAt: now };
    (t as { messages: Message[] }).messages = [...t.messages, msg];
    (t as { attachments: AttachmentMeta[] }).attachments = [...t.attachments, ...attachments.value];

    // La première réponse du personnel ou d'un vendeur horodate le SLA de première réponse.
    if (t.firstResponseAt === null && viewer.kind !== "CUSTOMER" && visibility === "PUBLIC") (t as { firstResponseAt: number }).firstResponseAt = now;
    // Réponse d'une partie en attente : sort de l'attente.
    if (visibility === "PUBLIC" && (viewer.kind === "CUSTOMER" && t.status === "WAITING_CUSTOMER" || viewer.kind === "SELLER" && t.status === "WAITING_SELLER")) {
      this.applyAction(t, "PARTY_REPLIED", viewer, undefined, undefined, now);
    }

    this.appendEvent(t, "MESSAGE_ADDED", { ...author, kind: viewer.kind }, visibility, visibility === "INTERNAL" ? "Note interne ajoutée" : "Message ajouté");
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_MESSAGE_ADDED", t.id, visibility);
    return ok(t);
  }

  /** Récupère une pièce jointe après contrôle d'accès au dossier. */
  getAttachment(viewer: Viewer, ticketId: string, attachmentId: string): SupportResult<{ mime: string; bytes: Uint8Array; filename: string }> {
    const t = this.tickets.get(ticketId);
    if (!t || !this.canView(viewer, t)) return fail("NOT_FOUND", "Pièce jointe introuvable.");
    const meta = t.attachments.find((a) => a.id === attachmentId);
    if (!meta) return fail("NOT_FOUND", "Pièce jointe introuvable.");
    // Une pièce jointe d'un message interne n'est jamais servie aux parties.
    if (meta.messageId) {
      const m = t.messages.find((x) => x.id === meta.messageId);
      if (m && m.visibility === "INTERNAL" && !this.canSeeInternal(viewer)) return fail("NOT_FOUND", "Pièce jointe introuvable.");
    }
    const ref = this.attachmentRef(t.id, attachmentId);
    const blob = ref ? this.store.get(ref) : null;
    if (!blob) return fail("NOT_FOUND", "Pièce jointe indisponible.");
    return ok({ mime: blob.mime, bytes: blob.bytes, filename: meta.filename });
  }

  // ── Cycle de vie ──────────────────────────────────────────────────────────

  /** Regroupe les actions de cycle de vie exposées par l'API (assignation, attentes, analyse, résolution…). */
  transition(viewer: Viewer, id: string, action: TicketAction, input: { message?: string; reason?: string } = {}): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canHandle(viewer) && !(viewer.kind === "CUSTOMER" && this.canView(viewer, t)) && !(viewer.kind === "SELLER" && this.canView(viewer, t))) {
      return fail("FORBIDDEN", "Action non autorisée.");
    }
    const spec = TRANSITIONS[action];
    const now = this.now();
    const message = (input.message ?? "").trim();
    const reason = (input.reason ?? "").trim();
    if (spec.requireMessage && message.length === 0) return fail("INVALID_INPUT", "Un message est obligatoire pour cette action.");
    if (spec.requireReason && reason.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire (3 caractères min.).");

    // Réouverture : fenêtre et quota contrôlés par la configuration.
    if (action === "REOPEN") {
      const c = canReopen(t, this.cfg, now);
      if (!c.ok) return c;
    }

    if (!this.applyAction(t, action, viewer, message, reason, now)) return fail("INVALID_STATE", "Transition impossible depuis l'état actuel.");

    if (message) {
      const msg: Message = { id: this.nextId("msg"), author: this.actor(viewer), visibility: "PUBLIC", body: message, attachmentIds: [], createdAt: now };
      (t as { messages: Message[] }).messages = [...t.messages, msg];
      this.appendEvent(t, "MESSAGE_ADDED", this.actor(viewer), "PUBLIC", "Message ajouté");
      if (t.firstResponseAt === null && viewer.kind !== "CUSTOMER") (t as { firstResponseAt: number }).firstResponseAt = now;
    }
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, `SUPPORT_${action}`, t.id, reason || message || undefined);
    return ok(t);
  }

  assign(viewer: Viewer, id: string, assignee: { id: string; name: string }): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canHandle(viewer)) return fail("FORBIDDEN", "Permission insuffisante.");
    const now = this.now();
    if (t.assignee && !sameId(t.assignee.id, viewer.id) && !has(viewer, "access.manage")) {
      // Un agent peut reprendre un dossier, mais la réaffectation à un tiers est journalisée.
    }
    (t as { assignee: { id: string; name: string } | null }).assignee = { id: assignee.id, name: assignee.name };
    if (t.status === "OPEN" || t.status === "TRIAGE" || t.status === "REOPENED") this.applyAction(t, "ASSIGN", viewer, undefined, undefined, now);
    else (t as { status: TicketStatus }).status = "ASSIGNED";
    this.appendEvent(t, "ASSIGNED", this.actor(viewer), "PUBLIC", `Pris en charge par ${assignee.name}`);
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_ASSIGNED", t.id, assignee.id);
    return ok(t);
  }

  escalate(viewer: Viewer, id: string, input: { reason: string; to?: string }): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    const reason = input.reason.trim();
    if (reason.length < 3) return fail("INVALID_INPUT", "Motif d'escalade obligatoire.");
    const allowed = this.canHandle(viewer) || (viewer.kind === "SELLER" && this.canView(viewer, t));
    if (!allowed) return fail("FORBIDDEN", "Action non autorisée.");
    const now = this.now();
    if (!this.applyAction(t, "ESCALATE", viewer, undefined, reason, now)) return fail("INVALID_STATE", "Escalade impossible depuis l'état actuel.");
    const to = (input.to ?? "SUPERVISION").trim().slice(0, 60);
    const level = (t.escalation?.level ?? 0) + 1;
    (t as { escalation: NonNullable<Ticket["escalation"]> }).escalation = { to, reason, by: this.actor(viewer), at: now, level };
    this.appendEvent(t, "ESCALATED", this.actor(viewer), "PUBLIC", `Escaladé à ${to}`, { level });
    // Un litige grave est transmis au centre d'opérations.
    if (this.deps.ops && (t.type === "DISPUTE" || t.sensitive || t.priority === "URGENT")) {
      this.deps.ops({ source: "DISPUTE", sourceId: `support:${t.id}:esc`, kind: "MANUAL_ESCALATION", detail: `Escalade ${t.id} vers ${to} : ${reason}`, ...(t.orderId ? { orderId: t.orderId } : {}), amountMinor: t.decisions.reduce((m, d) => Math.max(m, d.refundMinor), 0) });
      this.appendEvent(t, "OPS_CASE_LINKED", null, "INTERNAL", "Transmis au centre d'opérations");
    }
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_ESCALATED", t.id, `${to}: ${reason}`);
    return ok(t);
  }

  // ── Décisions (médiation) ─────────────────────────────────────────────────

  recordDecision(viewer: Viewer, id: string, input: DecisionInput): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canHandle(viewer)) return fail("FORBIDDEN", "Permission insuffisante.");
    const rationale = input.rationale.trim();
    if (rationale.length < 5) return fail("INVALID_INPUT", "Justification obligatoire (5 caractères min.).");
    const refundMinor = input.type === "REFUND_FULL" || input.type === "REFUND_PARTIAL" ? Math.max(0, Math.floor(input.refundMinor ?? 0)) : 0;
    if ((input.type === "REFUND_FULL" || input.type === "REFUND_PARTIAL") && refundMinor <= 0) return fail("INVALID_INPUT", "Montant de remboursement requis.");
    // Une décision qui bouge de l'argent exige la permission financière.
    if (refundMinor > 0 && !has(viewer, SUPPORT_PERMS.finance)) return fail("FORBIDDEN", "Seul un responsable financier peut décider d'un remboursement.");

    const now = this.now();
    const requiresApproval = refundMinor > this.cfg.fourEyesMinor;
    const confirmation: "REQUIRED" | "NONE" = input.confirmation ?? (refundMinor > 0 ? "REQUIRED" : "NONE");
    const needsExecution = refundMinor > 0;
    const decision: Decision = {
      id: this.nextId("dec"), type: input.type, rationale, reviewed: (input.reviewed ?? []).map((r) => r.trim()).filter(Boolean),
      refundMinor, currency: t.decisions[0]?.currency ?? "XOF", author: this.actor(viewer), at: now, requiresApproval,
      approval: null, confirmation,
      execution: needsExecution ? { mode: "MANUAL", status: "PENDING", reference: null, by: null, at: null } : { mode: "NONE", status: "NOT_REQUIRED", reference: null, by: null, at: null },
    };
    (t as { decisions: Decision[] }).decisions = [...t.decisions, decision];
    this.appendEvent(t, "DECISION_RECORDED", this.actor(viewer), "PUBLIC", `Décision : ${input.type}`, { refundMinor });
    this.appendEvent(t, "DECISION_RECORDED", this.actor(viewer), "INTERNAL", `Justification interne : ${rationale}`);
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_DECISION", t.id, `${input.type} ${refundMinor}`);
    return ok(t);
  }

  approveDecision(viewer: Viewer, id: string, decisionId: string): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!this.canHandle(viewer)) return fail("FORBIDDEN", "Permission insuffisante.");
    const d = t.decisions.find((x) => x.id === decisionId);
    if (!d) return fail("NOT_FOUND", "Décision introuvable.");
    if (!d.requiresApproval) return fail("CONFLICT", "Cette décision ne requiert pas de seconde validation.");
    if (d.approval) return fail("CONFLICT", "Décision déjà approuvée.");
    if (sameId(d.author.id, viewer.id)) return fail("SAME_PERSON", "La seconde validation doit venir d'une autre personne.");
    if (d.refundMinor > 0 && !has(viewer, SUPPORT_PERMS.finance)) return fail("FORBIDDEN", "Validation financière réservée au rôle habilité.");
    const now = this.now();
    (t as { decisions: Decision[] }).decisions = t.decisions.map((x) => (x.id === decisionId ? { ...x, approval: { by: this.actor(viewer), at: now } } : x));
    this.appendEvent(t, "DECISION_APPROVED", this.actor(viewer), "PUBLIC", "Décision validée par une seconde personne");
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_DECISION_APPROVED", t.id, decisionId);
    return ok(t);
  }

  /** Enregistre l'exécution effective d'un remboursement (référence obligatoire). Jamais automatique. */
  recordExecution(viewer: Viewer, id: string, decisionId: string, reference: string): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    if (!has(viewer, SUPPORT_PERMS.finance)) return fail("FORBIDDEN", "Seul un responsable financier peut enregistrer une exécution.");
    const d = t.decisions.find((x) => x.id === decisionId);
    if (!d) return fail("NOT_FOUND", "Décision introuvable.");
    if (d.refundMinor <= 0) return fail("CONFLICT", "Cette décision n'implique aucun mouvement d'argent.");
    if (d.requiresApproval && !d.approval) return fail("CONFLICT", "La double validation est requise avant l'exécution.");
    if (d.execution.status === "EXECUTED") return fail("CONFLICT", "Exécution déjà enregistrée.");
    const ref = reference.trim();
    if (ref.length < 3) return fail("INVALID_INPUT", "Référence d'opération obligatoire.");
    const now = this.now();
    (t as { decisions: Decision[] }).decisions = t.decisions.map((x) => (x.id === decisionId
      ? { ...x, execution: { mode: "MANUAL", status: "EXECUTED", reference: ref, by: this.actor(viewer), at: now } }
      : x));
    this.appendEvent(t, "EXECUTION_RECORDED", this.actor(viewer), "PUBLIC", `Remboursement exécuté (réf. ${ref})`, { refundMinor: d.refundMinor });
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_EXECUTION", t.id, `${d.id} ${ref}`);
    return ok(t);
  }

  // ── Fin de vie ────────────────────────────────────────────────────────────

  confirmResolution(viewer: Viewer, id: string): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    const mine = sameId(t.author.id, viewer.id);
    if (!mine && !this.canHandle(viewer)) return fail("FORBIDDEN", "Action non autorisée.");
    const now = this.now();
    const body = "Résolution confirmée par le client.";
    if (!this.applyAction(t, "CONFIRM", viewer, body, undefined, now)) return fail("INVALID_STATE", "Aucune résolution à confirmer dans l'état actuel.");
    const msg: Message = { id: this.nextId("msg"), author: this.actor(viewer), visibility: "PUBLIC", body, attachmentIds: [], createdAt: now };
    (t as { messages: Message[] }).messages = [...t.messages, msg];
    this.appendEvent(t, "CONFIRMED", this.actor(viewer), "PUBLIC", "Résolution confirmée par le client");
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_CONFIRMED", t.id);
    return ok(t);
  }

  reopen(viewer: Viewer, id: string, reason: string): SupportResult<Ticket> {
    const t = this.tickets.get(id);
    if (!t) return fail("NOT_FOUND", "Dossier introuvable.");
    const mine = sameId(t.author.id, viewer.id);
    if (!mine && !this.canHandle(viewer)) return fail("FORBIDDEN", "Action non autorisée.");
    const r = reason.trim();
    if (r.length < 3) return fail("INVALID_INPUT", "Motif de réouverture obligatoire.");
    const check = canReopen(t, this.cfg, this.now());
    if (!check.ok) return check;
    const now = this.now();
    if (!this.applyAction(t, "REOPEN", viewer, undefined, r, now)) return fail("INVALID_STATE", "Réouverture impossible.");
    (t as { reopenCount: number }).reopenCount = t.reopenCount + 1;
    (t as { closedAt: number | null }).closedAt = null;
    (t as { closedReason: string | null }).closedReason = null;
    this.appendEvent(t, "REOPENED", this.actor(viewer), "PUBLIC", `Dossier rouvert : ${r}`);
    (t as { updatedAt: number }).updatedAt = now;
    this.audit(viewer, "SUPPORT_REOPENED", t.id, r);
    return ok(t);
  }

  // ── Aide au tri (règles locales) ──────────────────────────────────────────

  triage(viewer: Viewer, description: string) {
    if (viewer.kind === "STAFF" && !has(viewer, SUPPORT_PERMS.view)) return fail("FORBIDDEN", "Permission insuffisante.");
    const s = this.assistant.triage(description);
    const articles = [...this.help.list({ publicView: viewer.kind !== "STAFF" })];
    return ok({ ...s, articles: articles.slice(0, 4).map((a) => ({ slug: a.slug, title: a.title })) });
  }

  // ── Interne ───────────────────────────────────────────────────────────────

  private applyAction(t: Ticket, action: TicketAction, viewer: Viewer, message: string | undefined, reason: string | undefined, now: number): boolean {
    const actorKind = viewer.kind === "STAFF" ? "STAFF" : viewer.kind;
    const out = applyTransition(action, t, actorKind, now);
    if (!out.ok) return false;
    const before = t.status;
    const o = out.value;
    (t as { status: TicketStatus }).status = o.status;
    (t as { closedAt: number | null }).closedAt = o.closedAt;
    (t as { closedReason: string | null }).closedReason = o.closedReason;
    (t as { waitingSince: number | null }).waitingSince = o.waitingSince;
    (t as { pausedMs: number }).pausedMs = o.pausedMs;
    const data: Record<string, string | number> = { from: before, to: o.status };
    this.appendEvent(t, "STATUS_CHANGED", this.actor(viewer), action === "ESCALATE" ? "PUBLIC" : "PUBLIC", `${STATUS_LABEL[before]} → ${STATUS_LABEL[o.status]}`, data);
    return true;
  }

  private appendEvent(t: Ticket, kind: TicketEventKind, actor: Actor | null, visibility: Visibility, summary: string, data?: Record<string, string | number>): void {
    (t as { events: TicketEvent[] }).events = [...t.events, this.event(kind, actor, visibility, summary, data)];
  }

  private event(kind: TicketEventKind, actor: Actor | null, visibility: Visibility, summary: string, data?: Record<string, string | number>): TicketEvent {
    const e: TicketEvent = { id: this.nextId("evt"), at: this.now(), kind, actor, visibility, summary, ...(data ? { data } : {}) };
    return e;
  }

  /** Range les pièces jointes dans le magasin après validation ; renvoie les métadonnées. */
  private acceptAttachments(ticketId: string, messageId: string | null, viewer: Viewer, inputs: readonly AttachmentInput[] | undefined, existing: readonly AttachmentMeta[]): SupportResult<AttachmentMeta[]> {
    const list = inputs ?? [];
    if (list.length === 0) return ok([]);
    if (existing.length + list.length > this.cfg.maxAttachmentsPerTicket) {
      return fail("INVALID_INPUT", `Maximum ${this.cfg.maxAttachmentsPerTicket} pièces jointes par dossier.`);
    }
    const author = this.actor(viewer);
    const out: AttachmentMeta[] = [];
    for (const a of list) {
      const filename = (a.filename ?? "piece-jointe").trim().slice(0, 120) || "piece-jointe";
      if (a.bytes.length === 0) return fail("INVALID_INPUT", "Pièce jointe vide.");
      if (a.bytes.length > this.cfg.maxAttachmentBytes) return fail("PAYLOAD_TOO_LARGE", `Pièce jointe trop volumineuse (${Math.round(this.cfg.maxAttachmentBytes / 1000)} Ko max).`);
      const real = detectMime(a.bytes);
      if (!real || !CAPTION_MIME.test(real)) return fail("INVALID_INPUT", "Type de fichier non autorisé (images, PDF ou texte).");
      if (a.mime && a.mime !== real) return fail("INVALID_INPUT", "Le type déclaré ne correspond pas au contenu du fichier.");
      const stored = this.store.put({ ticketId, filename, mime: real, bytes: a.bytes, uploadedBy: author, at: this.now() });
      const meta: AttachmentMeta = { id: `pja_${stored.ref}`, messageId, filename, mime: real, size: a.bytes.length, digest: stored.digest, digestAlgo: stored.digestAlgo, uploadedBy: author, at: this.now() };
      this.attachmentRefs.set(`${ticketId}:${meta.id}`, stored.ref);
      out.push(meta);
    }
    return ok(out);
  }

  private readonly attachmentRefs = new Map<string, string>();
  private attachmentRef(ticketId: string, attachmentId: string): string | null {
    return this.attachmentRefs.get(`${ticketId}:${attachmentId}`) ?? null;
  }

  private audit(viewer: Viewer, action: string, subject: string, detail?: string): void {
    this.deps.audit?.({ actorId: viewer.id, actorName: viewer.name, action, subject, ...(detail ? { detail } : {}) });
  }

  // ── Projections ───────────────────────────────────────────────────────────

  private summary(viewer: Viewer, t: Ticket, now: number): TicketSummary {
    const d = deadlinesFor(t, this.cfg, now);
    const cat = issueCategory(t.category);
    const lastPublic = [...t.messages].reverse().find((m) => m.visibility === "PUBLIC");
    return {
      id: t.id, type: t.type, subject: t.subject, category: t.category, categoryLabel: cat?.label ?? t.category, group: t.group,
      status: t.status, statusLabel: STATUS_LABEL[t.status], priority: t.priority, sensitive: t.sensitive,
      authorName: t.author.name, storeName: t.storeName, orderId: t.orderId,
      createdAt: t.createdAt, updatedAt: t.updatedAt, firstResponseAt: t.firstResponseAt,
      resolutionRemainingMs: d.resolutionRemainingMs, resolutionBreached: d.resolutionBreached,
      assigneeName: t.assignee?.name ?? null, lastPublicMessageAt: lastPublic?.createdAt ?? null,
    };
  }

  private detail(viewer: Viewer, t: Ticket): TicketDetail {
    const now = this.now();
    const internal = this.canSeeInternal(viewer);
    const messages = t.messages.filter((m) => m.visibility === "PUBLIC" || internal).map((m) => ({ ...m, authorName: m.author.name }));
    const events = t.events.filter((e) => e.visibility === "PUBLIC" || internal);
    const decisions = internal ? t.decisions : t.decisions.map((d) => ({ ...d, reviewed: [] }));
    const reopen = canReopen(t, this.cfg, now);
    const actions = viewer.kind === "STAFF" && this.canHandle(viewer)
      ? this.availableActions(viewer, t)
      : viewer.kind === "CUSTOMER" && sameId(t.author.id, viewer.id)
        ? this.availableActions(viewer, t)
        : [];
    const cat = issueCategory(t.category);
    return {
      ...this.summary(viewer, t, now),
      description: t.description, uniqueCode: this.codeFor(t.id), assignee: t.assignee, participants: t.participants,
      messages, events, attachments: t.attachments, decisions,
      order: t.orderId ? this.deps.orderFacts(viewer, t.orderId) : null,
      canReopen: reopen.ok,
      reopenWindowRemainingMs: t.closedAt !== null ? Math.max(0, t.closedAt + this.cfg.reopenWindowMs - now) : 0,
      actions,
    };
  }

  private codeCache = new Map<string, string>();
  private codeFor(id: string): string {
    // Le code lisible est dérivé de l'ordre de création (stable, affiché aux parties).
    let c = this.codeCache.get(id);
    if (!c) { c = `ND-${id.slice(-6).toUpperCase()}`; this.codeCache.set(id, c); }
    return c;
  }

  private availableActions(viewer: Viewer, t: Ticket): Array<{ action: TicketAction; label: string; requiresMessage: boolean; requiresReason: boolean }> {
    const kind = viewer.kind === "STAFF" ? "STAFF" : viewer.kind;
    return (Object.keys(TRANSITIONS) as TicketAction[])
      .filter((a) => {
        const spec = TRANSITIONS[a];
        if (!spec.from.includes(t.status) || !spec.actors.includes(kind)) return false;
        if (viewer.kind === "STAFF" && (a === "WITHDRAW")) return false;
        if (viewer.kind !== "STAFF" && (a === "ASSIGN" || a === "UNASSIGN" || a === "START_TRIAGE" || a === "PROPOSE_RESOLUTION" || a === "RESOLVE" || a === "CLOSE" || a === "START_REVIEW" || a.startsWith("REQUEST_"))) return false;
        return true;
      })
      .map((a) => ({ action: a, label: TRANSITIONS[a].label, requiresMessage: TRANSITIONS[a].requireMessage, requiresReason: TRANSITIONS[a].requireReason }));
  }
}
