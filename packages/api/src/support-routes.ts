import type { Permission, User } from "@nakul/marketplace";
import {
  ISSUE_CATEGORIES, ISSUE_GROUPS, SUPPORT_PERMS, STATUS_LABEL, TRANSITIONS,
  type AttachmentInput, type SupportCenter, type SupportErrorCode, type TicketAction, type Viewer,
} from "@nakul/support";
import type { ApiResponse, RequestInfo } from "./app.js";

/**
 * Routes du centre de support. Ne fait aucune I/O : traduit les requêtes HTTP en appels au
 * `SupportCenter` et met en forme les réponses. L'identité vient UNIQUEMENT de la session
 * (jamais du corps), les permissions sont vérifiées côté serveur et les faits de commande sont
 * relus par le centre via son adaptateur `orderFacts` (source de vérité marketplace).
 */

const STATUS: Record<SupportErrorCode, number> = {
  UNKNOWN: 404, NOT_FOUND: 404, FORBIDDEN: 403, NOT_ALLOWED: 403, ABOVE_AUTHORITY: 403, SAME_PERSON: 403,
  INVALID_INPUT: 400, INVALID_STATE: 409, CONFLICT: 409, PAYLOAD_TOO_LARGE: 413,
};
const json = (status: number, body: unknown): ApiResponse => ({ status, body });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });
const fromSupport = <T>(r: { ok: true; value: T } | { ok: false; code: SupportErrorCode; message: string }, status = 200): ApiResponse =>
  r.ok ? json(status, r.value) : err(STATUS[r.code], r.code, r.message);

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const bool = (v: unknown): boolean => v === true;

/** Décode une pièce jointe base64 (JSON) en octets. Renvoie null si le contenu est illisible. */
function decodeAttachments(v: unknown): AttachmentInput[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  const out: AttachmentInput[] = [];
  for (const raw of v) {
    const a = obj(raw);
    const data = s(a["dataBase64"]);
    if (!data) return null;
    try {
      const bytes = new Uint8Array(Buffer.from(data, "base64"));
      out.push({ filename: s(a["filename"]) || "piece-jointe", mime: s(a["mime"]), bytes });
    } catch { return null; }
  }
  return out;
}

export interface SupportCtx {
  center: SupportCenter;
  user: User | null;
  done: (r: ApiResponse) => ApiResponse;
  body: Record<string, unknown>;
  query: Record<string, string>;
  now: () => number;
  /** Vérifie une permission de personnel côté serveur (rôle de personnel du compte). */
  staffCan: (u: User, perm: Permission) => boolean;
  /** Boutique du vendeur connecté (approbation requise) ; null sinon. */
  sellerStoreId: (u: User) => string | null;
  /** Nom affiché d'un compte (jamais fourni par le client). */
  displayName: (id: string) => string | null;
}

const viewerOf = (u: User, storeId: string | null): Viewer => ({
  id: u.id,
  kind: u.role === "ADMIN" ? "STAFF" : u.role === "SELLER" ? "SELLER" : "CUSTOMER",
  name: u.name,
  permissions: u.permissions ?? [],
  storeId,
});

const limit = (q: Record<string, string>): { limit?: number; offset?: number } => {
  const out: { limit?: number; offset?: number } = {};
  const l = num(Number(q["limit"])); if (l !== undefined) out.limit = l;
  const o = num(Number(q["offset"])); if (o !== undefined) out.offset = o;
  return out;
};

/** Retourne null si la route n'est pas une route support. */
export async function supportRoute(req: RequestInfo, ctx: SupportCtx): Promise<ApiResponse | null> {
  const { method, path } = req;
  const isHelp = path === "/api/v1/help" || path.startsWith("/api/v1/help/");
  const isCustomer = path.startsWith("/api/v1/support/");
  const isSeller = path.startsWith("/api/v1/seller/support");
  const isAdmin = path.startsWith("/api/v1/admin/support/");
  if (!isHelp && !isCustomer && !isSeller && !isAdmin) return null;

  const u = ctx.user;
  const storeId = u && u.role === "SELLER" ? ctx.sellerStoreId(u) : null;
  const viewer = u ? viewerOf(u, storeId) : null;
  const need = (): Viewer | ApiResponse => viewer ?? err(401, "UNAUTHENTICATED", "Connexion requise");
  const b = ctx.body;
  const q = ctx.query;
  let m: RegExpExecArray | null;

  // ───── Centre d'aide (public) ─────
  if (isHelp) return helpRoutes(req, ctx);

  // ───── Espace client ─────
  if (isCustomer) {
    const v = need(); if ("status" in v) return v;
    const C = ctx.center;

    if (path === "/api/v1/support/categories" && method === "GET") {
      return ctx.done(json(200, { groups: ISSUE_GROUPS, categories: ISSUE_CATEGORIES.map((c) => ({ id: c.id, group: c.group, label: c.label, hint: c.hint, requiresOrder: c.requiresOrder, sensitive: c.sensitive, evidence: c.evidence })) }));
    }
    if (path === "/api/v1/support/tickets" && method === "GET") {
      return ctx.done(json(200, C.list(v, { openOnly: q["open"] === "1", ...limit(q) })));
    }
    if (path === "/api/v1/support/tickets" && method === "POST") {
      const attachments = decodeAttachments(b["attachments"]);
      if (attachments === null) return ctx.done(err(400, "INVALID_INPUT", "Pièces jointes illisibles."));
      const r = C.create(v, {
        categoryId: s(b["categoryId"]), subject: s(b["subject"]), description: s(b["description"]),
        orderId: s(b["orderId"]) || null, parcelId: s(b["parcelId"]) || null,
        attachments, idempotencyKey: s(b["idempotencyKey"]) || null,
      });
      if (!r.ok) return ctx.done(fromSupport(r));
      const detail = C.get(v, r.value.ticket.id);
      return ctx.done(detail.ok ? json(r.value.deduped ? 200 : 201, { ticket: detail.value.detail }) : fromSupport(detail));
    }
    if ((m = /^\/api\/v1\/support\/tickets\/([^/]+)$/.exec(path)) && method === "GET") {
      const r = C.get(v, decodeURIComponent(m[1]!));
      return ctx.done(r.ok ? json(200, { ticket: r.value.detail }) : fromSupport(r));
    }
    if ((m = /^\/api\/v1\/support\/tickets\/([^/]+)\/messages$/.exec(path)) && method === "POST") {
      const attachments = decodeAttachments(b["attachments"]);
      if (attachments === null) return ctx.done(err(400, "INVALID_INPUT", "Pièces jointes illisibles."));
      const r = C.addMessage(v, decodeURIComponent(m[1]!), { body: s(b["body"]), attachments });
      return ctx.done(r.ok ? ticketDetail(ctx, v, r.value.id) : fromSupport(r));
    }
    if ((m = /^\/api\/v1\/support\/tickets\/([^/]+)\/(confirm|reopen|withdraw)$/.exec(path)) && method === "POST") {
      const id = decodeURIComponent(m[1]!);
      const action = m[2]!;
      if (action === "confirm") return ctx.done(mutate(ctx, v, () => C.confirmResolution(v, id)));
      if (action === "reopen") return ctx.done(mutate(ctx, v, () => C.reopen(v, id, s(b["reason"]))));
      return ctx.done(mutate(ctx, v, () => C.transition(v, id, "WITHDRAW", { reason: s(b["reason"]) })));
    }
    if ((m = /^\/api\/v1\/support\/tickets\/([^/]+)\/attachments\/([^/]+)$/.exec(path)) && method === "GET") {
      const r = C.getAttachment(v, decodeURIComponent(m[1]!), decodeURIComponent(m[2]!));
      if (!r.ok) return ctx.done(fromSupport(r));
      return ctx.done(json(200, { attachment: { id: m[2], filename: r.value.filename, mime: r.value.mime, dataBase64: Buffer.from(r.value.bytes).toString("base64") } }));
    }
    return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
  }

  // ───── Espace vendeur ─────
  if (isSeller) {
    const v = need(); if ("status" in v) return v;
    if (v.kind !== "SELLER") return ctx.done(err(403, "FORBIDDEN", "Espace vendeur réservé aux boutiques."));
    const C = ctx.center;
    const base = "/api/v1/seller/support";
    if (path === base && method === "GET") return ctx.done(json(200, C.list(v, { openOnly: true, ...limit(q) })));
    if (path === `${base}/tickets` && method === "GET") return ctx.done(json(200, C.list(v, limit(q))));
    if ((m = new RegExp(`^${base}/tickets/([^/]+)$`).exec(path)) && method === "GET") {
      const r = C.get(v, decodeURIComponent(m[1]!));
      return ctx.done(r.ok ? json(200, { ticket: r.value.detail }) : fromSupport(r));
    }
    if ((m = new RegExp(`^${base}/tickets/([^/]+)/messages$`).exec(path)) && method === "POST") {
      const r = C.addMessage(v, decodeURIComponent(m[1]!), { body: s(b["body"]) });
      return ctx.done(r.ok ? ticketDetail(ctx, v, r.value.id) : fromSupport(r));
    }
    if ((m = new RegExp(`^${base}/tickets/([^/]+)/escalate$`).exec(path)) && method === "POST") {
      const id = decodeURIComponent(m[1]!);
      return ctx.done(mutate(ctx, v, () => C.escalate(v, id, { reason: s(b["reason"]) })));
    }
    return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
  }

  // ───── Console d'administration du support ─────
  const v = need(); if ("status" in v) return v;
  const C = ctx.center;
  const adminPrefix = "/api/v1/admin/support/";

  // Articles d'aide : permission dédiée.
  if (path.startsWith(`${adminPrefix}articles`)) {
    if (!ctx.staffCan(u!, SUPPORT_PERMS.articles as Permission)) return ctx.done(err(403, "FORBIDDEN", "Votre rôle ne gère pas les articles d'aide."));
    if (path === `${adminPrefix}articles` && method === "GET") return ctx.done(json(200, C.help.list({ publicView: false, ...(q["group"] ? { group: q["group"] as never } : {}) })));
    if (path === `${adminPrefix}articles` && method === "POST") {
      const r = C.help.upsert({
        slug: s(b["slug"]), title: s(b["title"]), group: (s(b["group"]) || "PLATFORM") as never,
        summary: s(b["summary"]), body: s(b["body"]),
        relatedCategoryIds: strArr(b["relatedCategoryIds"]), tags: strArr(b["tags"]),
        ...(b["published"] === undefined ? {} : { published: bool(b["published"]) }),
      }, v);
      return ctx.done(fromSupport(r, 201));
    }
    if ((m = new RegExp(`^${adminPrefix}articles/([^/]+)/publish$`).exec(path)) && method === "POST") {
      return ctx.done(fromSupport(C.help.setPublished(decodeURIComponent(m[1]!), bool(b["published"]), v)));
    }
  }

  // Lectures du personnel : permission « claims.view » (le centre filtre aussi par permission).
  if (!ctx.staffCan(u!, SUPPORT_PERMS.view as Permission)) return ctx.done(err(403, "FORBIDDEN", "Votre rôle ne permet pas de consulter les dossiers de support."));

  if (path === `${adminPrefix}stats` && method === "GET") {
    return ctx.done(fromSupport(C.stats(v, { ...(q["storeId"] ? { storeId: q["storeId"] } : {}) })));
  }
  if (path === `${adminPrefix}queue` && method === "GET") {
    return ctx.done(json(200, C.queue(v, {
      ...(q["priority"] ? { priority: q["priority"] as never } : {}), ...(q["group"] ? { group: q["group"] as never } : {}),
      ...(q["q"] ? { q: q["q"] } : {}), ...limit(q),
    })));
  }
  if (path === `${adminPrefix}tickets` && method === "GET") {
    return ctx.done(json(200, C.list(v, {
      ...(q["status"] ? { status: q["status"] as never } : {}), ...(q["group"] ? { group: q["group"] as never } : {}),
      ...(q["priority"] ? { priority: q["priority"] as never } : {}), ...(q["storeId"] ? { storeId: q["storeId"] } : {}),
      ...(q["assigned"] === "me" ? { assigneeId: u!.id } : {}), ...(q["q"] ? { q: q["q"] } : {}), ...limit(q),
    })));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)$`).exec(path)) && method === "GET") {
    const r = C.get(v, decodeURIComponent(m[1]!));
    return ctx.done(r.ok ? json(200, { ticket: r.value.detail }) : fromSupport(r));
  }

  // Actions du personnel : permission « cases.handle ».
  const canHandle = ctx.staffCan(u!, SUPPORT_PERMS.handle as Permission);
  const requireHandle = (): ApiResponse | null => (canHandle ? null : err(403, "FORBIDDEN", "Votre rôle ne traite pas les dossiers de support."));

  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/assign$`).exec(path)) && method === "POST") {
    const g = requireHandle(); if (g) return ctx.done(g);
    const id = decodeURIComponent(m[1]!);
    const assigneeId = s(b["assigneeId"]) || u!.id;
    const assigneeName = ctx.displayName(assigneeId) ?? assigneeId;
    return ctx.done(mutate(ctx, v, () => C.assign(v, id, { id: assigneeId, name: assigneeName })));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/actions$`).exec(path)) && method === "POST") {
    const g = requireHandle(); if (g) return ctx.done(g);
    const action = s(b["action"]) as TicketAction;
    if (!(action in TRANSITIONS)) return ctx.done(err(400, "INVALID_INPUT", "Action inconnue."));
    const id = decodeURIComponent(m[1]!);
    return ctx.done(mutate(ctx, v, () => C.transition(v, id, action, { message: s(b["message"]), reason: s(b["reason"]) })));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/escalate$`).exec(path)) && method === "POST") {
    const g = requireHandle(); if (g) return ctx.done(g);
    const to = s(b["to"]) || undefined;
    const id = decodeURIComponent(m[1]!);
    return ctx.done(mutate(ctx, v, () => C.escalate(v, id, { reason: s(b["reason"]), ...(to ? { to } : {}) })));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/decisions$`).exec(path)) && method === "POST") {
    const g = requireHandle(); if (g) return ctx.done(g);
    const type = s(b["type"]);
    const reviewed = strArr(b["reviewed"]);
    const confirmation = s(b["confirmation"]);
    const refund = num(b["refundMinor"]);
    const r = C.recordDecision(v, decodeURIComponent(m[1]!), {
      type: type as never, rationale: s(b["rationale"]),
      ...(reviewed.length ? { reviewed } : {}), ...(refund !== undefined ? { refundMinor: refund } : {}),
      ...(confirmation === "REQUIRED" || confirmation === "NONE" ? { confirmation } : {}),
    });
    return ctx.done(r.ok ? ticketDetail(ctx, v, r.value.id) : fromSupport(r));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/decisions/([^/]+)/approve$`).exec(path)) && method === "POST") {
    const g = requireHandle(); if (g) return ctx.done(g);
    const id = decodeURIComponent(m[1]!); const decisionId = decodeURIComponent(m[2]!);
    return ctx.done(mutate(ctx, v, () => C.approveDecision(v, id, decisionId)));
  }
  if ((m = new RegExp(`^${adminPrefix}tickets/([^/]+)/decisions/([^/]+)/execute$`).exec(path)) && method === "POST") {
    const id = decodeURIComponent(m[1]!); const decisionId = decodeURIComponent(m[2]!);
    return ctx.done(mutate(ctx, v, () => C.recordExecution(v, id, decisionId, s(b["reference"]))));
  }
  return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
}

// ───── Centre d'aide public ─────

function helpRoutes(req: RequestInfo, ctx: SupportCtx): ApiResponse {
  const { method, path } = req;
  const H = ctx.center.help;
  const q = ctx.query;
  if (path === "/api/v1/help" && method === "GET") {
    return ctx.done(json(200, { groups: H.groups(true), popular: H.list({ publicView: true }).slice(0, 4).map((a) => ({ slug: a.slug, title: a.title, summary: a.summary, group: a.group })) }));
  }
  if (path === "/api/v1/help/categories" && method === "GET") {
    return ctx.done(json(200, { groups: ISSUE_GROUPS, categories: ISSUE_CATEGORIES.map((c) => ({ id: c.id, group: c.group, label: c.label, hint: c.hint, requiresOrder: c.requiresOrder, evidence: c.evidence })) }));
  }
  if (path === "/api/v1/help/articles" && method === "GET") {
    return ctx.done(json(200, H.list({ publicView: true, ...(q["group"] ? { group: q["group"] as never } : {}), ...(q["q"] ? { q: q["q"] } : {}) })));
  }
  const m = /^\/api\/v1\/help\/articles\/([^/]+)$/.exec(path);
  if (m && method === "GET") {
    const r = H.getBySlug(decodeURIComponent(m[1]!), true);
    return ctx.done(r.ok ? json(200, r.value) : err(404, "NOT_FOUND", "Article introuvable."));
  }
  return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
}

// ───── Utilitaires ─────

/** Convertit un ticket muté en vue détaillée projetée pour le lecteur. */
function ticketDetail(ctx: SupportCtx, viewer: Viewer, id: string): ApiResponse {
  const r = ctx.center.get(viewer, id);
  return r.ok ? json(200, { ticket: r.value.detail }) : fromSupport(r);
}

function mutate(ctx: SupportCtx, viewer: Viewer, run: () => { ok: true; value: { id: string } } | { ok: false; code: SupportErrorCode; message: string }): ApiResponse {
  const r = run();
  return r.ok ? ticketDetail(ctx, viewer, r.value.id) : fromSupport(r);
}
