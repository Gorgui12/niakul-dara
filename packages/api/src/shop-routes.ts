import { getCountryConfig } from "@nakul/config-country";
import type { DeliveryService } from "@nakul/delivery";
import type { Marketplace, User, Result, Moderation, StoreStatus } from "@nakul/marketplace";
import type { FakeProvider, PaymentPort, PaymentService } from "@nakul/payments";
import type { SupportCenter } from "@nakul/support";
import type { ApiResponse, RequestInfo } from "./app.js";
import { deliveryRoute } from "./delivery-routes.js";
import { registerParcelForReadyOrder } from "./delivery-bridge.js";
import type { PaymentInitiation } from "./payment-runtime.js";
import { supportRoute } from "./support-routes.js";
import type { RateLimiter } from "./rate-limit.js";
import type { CloudinaryConfig } from "./images-config.js";
import { decodeDataImage, deleteProductImage, uploadProductImage } from "./images.js";

export interface ShopDeps {
  market: Marketplace;
  payments: PaymentService;
  /** Port asynchrone durable (PostgreSQL). Présent : checkout et webhooks passent par la source durable. */
  finance?: PaymentPort;
  /** Logistique du dernier kilomètre (console admin + application livreur). Absent : ces routes n'existent pas. */
  delivery?: { service: DeliveryService; sync: (missionId: string) => Promise<void> };
  /** Centre de support (aide, réclamations, litiges). Absent : ces routes n'existent pas. */
  support?: { center: SupportCenter; sellerStoreId: (u: User) => string | null };
  /** Initiation du paiement chez un prestataire réel (Wave/Orange Money). Absent : paiement simulé ou indisponible. */
  paymentInitiation?: PaymentInitiation | null;
  /** Horloge (preuves de remise). Défaut : `Date.now`. */
  now?: () => number;
  /** Origines front autorisées (CORS + contrôle d'origine des requêtes qui modifient). */
  allowedOrigins: string[];
  secureCookies: boolean;
  sessionTtlMs: number;
  /**
   * MODE TEST : active /dev/* (paiement simulé via le faux prestataire, avancement de colis simulé).
   * `null` en production : ces routes n'existent alors pas.
   */
  test: { provider: FakeProvider; now: () => number } | null;
  limits?: { auth?: RateLimiter; checkout?: RateLimiter; images?: RateLimiter };
  /** Moyens de paiement réellement configurés (vide tant qu'aucun prestataire réel n'est branché). */
  paymentMethods: Array<{ id: string; label: string }>;
  applyEffects: (e: Parameters<Marketplace["applyEffects"]>[0]) => void;
  /** Écritures différées du centre d'opérations (ingestion d'anomalies, audit), synchronisées avec `market.flush()`. */
  flushOps?: () => Promise<void>;
  /** Journal d'audit chaîné (lecture et vérification d'intégrité). */
  audit?: { list(f: { actor?: string; action?: string; subject?: string; limit?: number; offset?: number }): unknown | Promise<unknown> };
  cloudinary?: CloudinaryConfig | null;
  /** Résumé du centre de cas pour l'opérateur courant (null s'il ne traite pas de cas). */
  opsSummary?: (u: User) => { open: number; overdue: number } | null | Promise<{ open: number; overdue: number } | null>;
}

const STATUS = { INVALID_INPUT: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, OUT_OF_STOCK: 409, INVALID_STATE: 409, STORE_NOT_APPROVED: 403 } as const;
const json = (status: number, body: unknown, headers?: Record<string, string>): ApiResponse => ({ status, body, ...(headers ? { headers } : {}) });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });
const fromResult = <T>(r: Result<T>, okStatus = 200, headers?: Record<string, string>): ApiResponse =>
  r.ok ? json(okStatus, r.value, headers) : err(STATUS[r.code], r.code, r.message);

export const COOKIE = "nd_session";
const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown) => (typeof v === "string" ? v : "");
const pick = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const num = (v: string | undefined) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const deleteRemovedImages = (cfg: CloudinaryConfig | null | undefined, before: { images: Array<{ url: string }> }, after: { images: Array<{ url: string }> }) => {
  if (!cfg) return;
  const kept = new Set(after.images.map((i) => i.url));
  const removed = before.images.filter((i) => !kept.has(i.url)).map((i) => i.url);
  if (removed.length) void Promise.all(removed.map((url) => deleteProductImage(cfg, url)));
};

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function sessionUser(req: RequestInfo, d: ShopDeps): User | null {
  return d.market.authenticate(readCookie(req.headers["cookie"], COOKIE));
}

export function corsHeaders(req: RequestInfo, d: ShopDeps): Record<string, string> {
  const o = req.headers["origin"];
  if (!o || !d.allowedOrigins.includes(o)) return {};
  return {
    "access-control-allow-origin": o, "access-control-allow-credentials": "true", vary: "Origin",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS", "access-control-allow-headers": "content-type",
  };
}

const cookieHeader = (d: ShopDeps, token: string, maxAgeS: number) =>
  `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=${d.secureCookies ? "None" : "Lax"}; Path=/; Max-Age=${maxAgeS}${d.secureCookies ? "; Secure" : ""}`;

/** Retourne null si la route n'est pas une route boutique. */
export async function shopRoute(req: RequestInfo, d: ShopDeps): Promise<ApiResponse | null> {
  const response = await shopRouteInner(req, d);
  if (!response || req.method === "GET" || req.method === "OPTIONS" || response.status >= 400) return response;
  try {
    await d.market.flush();
    await d.flushOps?.();
  } catch {
    return json(500, { error: { code: "PERSISTENCE_ERROR", message: "Échec de la persistance" } }, corsHeaders(req, d));
  }
  return response;
}

async function shopRouteInner(req: RequestInfo, d: ShopDeps): Promise<ApiResponse | null> {
  const { method } = req;
  const path = req.path;
  const isApi = path.startsWith("/api/v1/");
  const isDev = path.startsWith("/dev/");
  if (!isApi && !isDev) return null;
  if (isDev && !d.test) return err(404, "NOT_FOUND", "Route inconnue");

  const cors = corsHeaders(req, d);
  const done = (r: ApiResponse): ApiResponse => ({ ...r, headers: { ...cors, ...(r.headers ?? {}) } });
  if (method === "OPTIONS") return done(json(204, null));

  // Protection CSRF : toute requête qui modifie doit venir d'une origine autorisée (ou n'avoir aucune en-tête Origin : client non-navigateur).
  if (method !== "GET") {
    const o = req.headers["origin"];
    if (o && !d.allowedOrigins.includes(o)) return err(403, "BAD_ORIGIN", "Origine non autorisée");
    if (req.rawBody.trim() !== "" && !(req.headers["content-type"] ?? "").startsWith("application/json")) return err(415, "UNSUPPORTED_MEDIA_TYPE", "JSON requis");
  }

  let body: Record<string, unknown> = {};
  if (req.rawBody.trim() !== "") {
    try { body = obj(JSON.parse(req.rawBody)); } catch { return done(err(400, "INVALID_JSON", "Corps JSON invalide")); }
  }
  const user = sessionUser(req, d);
  const need = (): User | ApiResponse => user ?? err(401, "UNAUTHENTICATED", "Connexion requise");
  const q = req.query ?? {};
  const bad = (m: string) => err(405, "METHOD_NOT_ALLOWED", m);
  const M = d.market;
  const route = (() => `${method} ${path}`)();
  let m: RegExpExecArray | null;

  // ───── logistique (console admin + application livreur) ─────
  if (d.delivery && (path.startsWith("/api/v1/admin/logistics/") || path.startsWith("/api/v1/driver/"))) {
    const r = await deliveryRoute(req, {
      delivery: d.delivery.service,
      sync: d.delivery.sync,
      staffCan: (usr, perm) => M.adminStaffCan(usr, perm).ok,
      findUser: (id) => M.findUser(id),
      findUserByEmail: (email) => M.findUserByEmail(email),
      createDriverAccount: (email, password, name) => M.createUser(email, password, name, "DRIVER"),
      done, body, user, query: q, now: d.now ?? (() => Date.now()),
    });
    if (r) {
      try {
        await M.flush();
        await d.delivery.service.flush();
      } catch {
        return done(err(500, "PERSISTENCE_FAILED", "Échec de l'enregistrement durable"));
      }
      return r;
    }
  }

  // ───── support (public, client, vendeur, console admin) ─────
  if (d.support && (path === "/api/v1/help" || path.startsWith("/api/v1/help/") || path.startsWith("/api/v1/support/") || path.startsWith("/api/v1/seller/support") || path.startsWith("/api/v1/admin/support/"))) {
    const r = await supportRoute(req, {
      center: d.support.center,
      user,
      done,
      body,
      query: q,
      now: d.now ?? (() => Date.now()),
      staffCan: (usr, perm) => M.adminStaffCan(usr, perm).ok,
      sellerStoreId: (usr) => d.support!.sellerStoreId(usr),
      displayName: (id) => M.displayName(id),
    });
    if (r) return r;
  }

  // ───── public ─────
  if (route === "GET /api/v1/config") {
    const country = getCountryConfig("SN");
    return done(json(200, { currency: country.currency.code, coverage: country.coverage, paymentMethods: d.paymentMethods, testMode: d.test !== null, paymentsAvailable: d.paymentMethods.length > 0 || d.test !== null }));
  }
  if (route === "GET /api/v1/products") {
    return done(json(200, M.listProducts({
      ...(q["search"] ? { search: q["search"].slice(0, 100) } : {}), ...(q["category"] ? { category: q["category"] } : {}),
      ...(q["sort"] ? { sort: q["sort"] } : {}),
      ...(num(q["minPrice"]) !== undefined ? { minPrice: num(q["minPrice"])! } : {}), ...(num(q["maxPrice"]) !== undefined ? { maxPrice: num(q["maxPrice"])! } : {}),
      ...(q["store"] ? { store: q["store"].slice(0, 80) } : {}), ...(q["inStock"] === "1" ? { inStock: true } : {}),
      ...(q["brand"] ? { brand: q["brand"].slice(0, 60) } : {}),
      // Filtres d'attributs : `attr.<clé>=<valeur>` ; seuls ceux de la catégorie demandée sont appliqués par le cœur.
      attrs: Object.fromEntries(Object.entries(q).filter(([k]) => /^attr\.[a-z_]{1,40}$/.test(k)).map(([k, v]) => [k.slice(5), v.slice(0, 80)])),
      ...(num(q["limit"]) !== undefined ? { limit: num(q["limit"])! } : {}), ...(num(q["offset"]) !== undefined ? { offset: num(q["offset"])! } : {}),
    })));
  }
  if (route === "GET /api/v1/search/suggest") return done(json(200, M.suggest(q["q"] ?? "")));
  if (route === "GET /api/v1/categories") return done(json(200, M.categories()));
  if ((m = /^\/api\/v1\/categories\/([^/]{1,80})$/.exec(path)) && method === "GET") return done(fromResult(M.categoryDetail(decodeURIComponent(m[1]!))));
  if (route === "GET /api/v1/taxonomy") return done(json(200, M.taxonomyTree()));
  if (route === "GET /api/v1/catalog/feed") return done(json(200, M.catalogFeed()));
  if ((m = /^\/api\/v1\/stores\/([^/]+)$/.exec(path))) return method === "GET" ? done(fromResult(M.publicStore(decodeURIComponent(m[1]!)))) : done(bad("GET uniquement"));
  if ((m = /^\/api\/v1\/products\/([^/]+)$/.exec(path))) return method === "GET" ? done(fromResult(M.getProduct(decodeURIComponent(m[1]!)))) : done(bad("GET uniquement"));
  if (route === "POST /api/v1/cart/quote") {
    return done(fromResult(M.quote(Array.isArray(body["items"]) ? (body["items"] as Array<{ productId: string; quantity: number }>).map((i) => ({ productId: s(obj(i)["productId"]), quantity: obj(i)["quantity"] as number })) : [])));
  }

  // ───── auth ─────
  if (route === "POST /api/v1/auth/register" || route === "POST /api/v1/auth/login") {
    const wait = d.limits?.auth?.take(`auth:${req.ip ?? "?"}`) ?? 0;
    if (wait > 0) return done(json(429, { error: { code: "RATE_LIMITED", message: "Trop de tentatives", retryAfterSeconds: wait } }));
    if (path.endsWith("/register")) {
      const role = s(body["role"]) === "SELLER" ? "SELLER" : s(body["role"]) === "BUYER" ? "BUYER" : null;
      if (!role) return done(err(400, "INVALID_INPUT", "Rôle invalide"));
      const r = M.register({ email: s(body["email"]), password: s(body["password"]), name: s(body["name"]), role, storeName: s(body["storeName"]), city: s(body["city"]) });
      if (!r.ok) return done(fromResult(r));
    }
    const l = M.login(s(body["email"]), s(body["password"]));
    if (!l.ok) return done(fromResult(l));
    await M.flush();
    return done(json(path.endsWith("/register") ? 201 : 200, { user: l.value.user }, { "set-cookie": cookieHeader(d, l.value.token, Math.floor(d.sessionTtlMs / 1000)) }));
  }
  if (route === "POST /api/v1/auth/logout") {
    M.logout(readCookie(req.headers["cookie"], COOKIE));
    await M.flush();
    return done(json(200, { ok: true }, { "set-cookie": cookieHeader(d, "", 0) }));
  }
  if (route === "GET /api/v1/auth/me") return done(user ? json(200, { user }) : err(401, "UNAUTHENTICATED", "Non connecté"));

  // ───── acheteur ─────
  if (route === "POST /api/v1/orders") {
    const u = need(); if ("status" in u) return done(u);
    const wait = d.limits?.checkout?.take(`co:${u.id}`) ?? 0;
    if (wait > 0) return done(json(429, { error: { code: "RATE_LIMITED", message: "Trop de commandes", retryAfterSeconds: wait } }));
    const a = obj(body["address"]);
    const items = Array.isArray(body["items"]) ? (body["items"] as unknown[]).map((i) => ({ productId: s(obj(i)["productId"]), quantity: obj(i)["quantity"] as number })) : [];
    const input = { items, address: { fullName: s(a["fullName"]), phone: s(a["phone"]), city: s(a["city"]), line: s(a["line"]) }, idempotencyKey: s(req.headers["idempotency-key"] ?? body["idempotencyKey"]) };
    const r = d.finance ? await M.checkoutWithPort(u, input) : M.checkout(u, input);
    if (!r.ok) return done(fromResult(r));
    if (!r.value.created) return done(json(200, r.value.order));
    // Nouvelle commande : on initie le paiement chez le prestataire et on renvoie l'URL de redirection.
    // Un échec d'initiation ne détruit pas la commande (le paiement reste en attente), l'acheteur peut réessayer.
    if (d.paymentInitiation) {
      try {
        const { paymentUrl } = await d.paymentInitiation.initiate({
          orderId: r.value.order.id, amount: r.value.order.totalMinor, currency: r.value.order.currency,
          buyer: { name: u.name, email: u.email, phone: s(a["phone"]) },
        });
        return done(json(201, { ...r.value.order, paymentUrl }));
      } catch {
        // Ignoré volontairement : la commande existe, aucun argent n'a été déplacé.
      }
    }
    return done(json(201, r.value.order));
  }
  if (route === "GET /api/v1/orders") { const u = need(); return done("status" in u ? u : json(200, (await M.sweep(), M.listOrdersFor(u)))); }
  if ((m = /^\/api\/v1\/orders\/([^/]+)$/.exec(path)) && method === "GET") {
    const u = need(); if ("status" in u) return done(u);
    await M.sweep();
    const orderId = decodeURIComponent(m[1]!);
    const own = M.getOrderFor(u, orderId);
    if (!own.ok) return done(fromResult(own));
    // Retour de la page de paiement ou webhook perdu : on interroge activement le prestataire avant de répondre.
    if (d.paymentInitiation && (own.value.paymentStatus === "PENDING" || own.value.paymentStatus === "INITIATED")) {
      try { await d.paymentInitiation.sync(orderId); } catch { /* réseau : on renverra l'état connu */ }
      return done(fromResult(M.getOrderFor(u, orderId)));
    }
    return done(fromResult(own));
  }
  if (route === "POST /api/v1/claims") {
    const u = need(); if ("status" in u) return done(u);
    return done(fromResult(M.openClaim(u, s(body["parcelId"]), s(body["reason"])), 201));
  }
  if (route === "GET /api/v1/claims") { const u = need(); return done("status" in u ? u : json(200, M.claimsFor(u))); }

  // ───── vendeur ─────
  if (path.startsWith("/api/v1/seller/")) {
    const u = need(); if ("status" in u) return done(u);
    if (route === "GET /api/v1/seller/me") return done(fromResult(M.sellerProfile(u)));
    if (route === "GET /api/v1/seller/products") return done(fromResult(M.sellerProducts(u)));
    if (route === "PATCH /api/v1/seller/store") return done(fromResult(M.sellerUpdateStore(u, body)));
    if (route === "GET /api/v1/seller/summary") return done(fromResult(M.sellerSummary(u, pick({ from: num(q["from"]), to: num(q["to"]) }))));
    if (route === "GET /api/v1/seller/catalog")
      return done(fromResult(M.sellerCatalog(u, pick({ q: q["q"]?.slice(0, 100), status: q["status"], stock: q["stock"], sort: q["sort"], limit: num(q["limit"]), offset: num(q["offset"]) }))));
    if (route === "POST /api/v1/seller/products/bulk") return done(fromResult(M.sellerBulk(u, body["ids"], body["action"])));
    if (route === "POST /api/v1/seller/products/import") return done(fromResult(M.sellerImport(u, body["rows"], body["dryRun"] !== false)));
    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)\/stock$/.exec(path)) && method === "POST") return done(fromResult(M.adjustStock(u, decodeURIComponent(m[1]!), { onHand: body["onHand"], reason: body["reason"] })));
    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)$/.exec(path)) && method === "GET") return done(fromResult(M.sellerProduct(u, decodeURIComponent(m[1]!))));
    if (route === "GET /api/v1/seller/stock") return done(fromResult(M.sellerStock(u, pick({ level: q["level"], q: q["q"]?.slice(0, 100) }))));
    if (route === "GET /api/v1/seller/stock/moves") return done(fromResult(M.sellerStockMoves(u, pick({ productId: q["productId"], limit: num(q["limit"]), offset: num(q["offset"]) }))));
    if (route === "GET /api/v1/seller/finance/transactions") return done(fromResult(M.sellerTransactions(u, pick({ from: num(q["from"]), to: num(q["to"]), kind: q["kind"], limit: num(q["limit"]), offset: num(q["offset"]) }))));
    if (route === "GET /api/v1/seller/claims") return done(fromResult(M.sellerClaims(u)));
    if ((m = /^\/api\/v1\/seller\/orders\/([^/]+)$/.exec(path)) && method === "GET") return done(fromResult((await M.sweep(), M.sellerOrder(u, decodeURIComponent(m[1]!)))));

    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)\/images$/.exec(path)) && method === "POST") {
      if (!d.cloudinary) return done(err(503, "IMAGES_UNAVAILABLE", "Téléversement d'images non configuré"));
      const wait = d.limits?.images?.take(`img:${u.id}`) ?? 0;
      if (wait > 0) return done(json(429, { error: { code: "RATE_LIMITED", message: "Trop de téléversements", retryAfterSeconds: wait } }));
      const id = decodeURIComponent(m[1]!);
      const owned = M.sellerProduct(u, id);
      if (!owned.ok) return done(fromResult(owned));
      if (owned.value.images.length >= 8) return done(err(400, "INVALID_INPUT", "Images invalides (8 maximum)"));
      const img = decodeDataImage(body["dataUrl"] ?? body["image"]);
      if ("error" in img) return done(err(400, "INVALID_INPUT", img.error));
      const up = await uploadProductImage(d.cloudinary, id, img);
      if ("error" in up) return done(err(502, "UPLOAD_FAILED", up.error));
      const r = M.addProductImage(u, id, { url: up.url, alt: typeof body["alt"] === "string" ? body["alt"].trim().slice(0, 120) : "" });
      if (!r.ok || !r.value.images.some((i: { url: string }) => i.url === up.url)) void deleteProductImage(d.cloudinary, up.url);
      return done(fromResult(r));
    }
    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)\/images$/.exec(path)) && method === "PATCH") {
      const id = decodeURIComponent(m[1]!);
      const before = M.sellerProduct(u, id);
      if (!before.ok) return done(fromResult(before));
      const r = M.setProductImages(u, id, body["images"]);
      if (r.ok) deleteRemovedImages(d.cloudinary, before.value, r.value);
      return done(fromResult(r));
    }
    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)\/images$/.exec(path)) && method === "DELETE") {
      const id = decodeURIComponent(m[1]!);
      const before = M.sellerProduct(u, id);
      if (!before.ok) return done(fromResult(before));
      const r = M.removeProductImage(u, id, typeof body["url"] === "string" ? body["url"] : "");
      if (r.ok) deleteRemovedImages(d.cloudinary, before.value, r.value);
      return done(fromResult(r));
    }
    if (route === "POST /api/v1/seller/products") return done(fromResult(M.createProduct(u, body), 201));
    if ((m = /^\/api\/v1\/seller\/products\/([^/]+)$/.exec(path)) && method === "PATCH") {
      const id = decodeURIComponent(m[1]!);
      const before = body["images"] !== undefined ? M.sellerProduct(u, id) : null;
      if (before && !before.ok) return done(fromResult(before));
      const r = M.updateProduct(u, id, body);
      if (r.ok && before) deleteRemovedImages(d.cloudinary, before.value, r.value);
      return done(fromResult(r));
    }
    if (route === "GET /api/v1/seller/orders") return done(fromResult((await M.sweep(), M.sellerOrders_(u, pick({ state: q["state"], q: q["q"]?.slice(0, 100), from: num(q["from"]), to: num(q["to"]) })))));
    if (route === "GET /api/v1/seller/finance") return done(fromResult(M.sellerFinance(u)));
    if (route === "GET /api/v1/seller/payouts") return done(fromResult((await M.sweep(), M.sellerPayouts(u))));
    if (route === "POST /api/v1/seller/payouts") return done(fromResult((await M.sweep(), M.sellerRequestPayout(u, body["itemIds"])), 201));
    if ((m = /^\/api\/v1\/seller\/orders\/([^/]+)\/(accept|reject|prepare|ready)$/.exec(path)) && method === "POST") {
      const sellerOrderId = decodeURIComponent(m[1]!);
      const action = m[2] as "accept" | "reject" | "prepare" | "ready";
      const r = M.sellerAction(u, sellerOrderId, action, s(body["reason"]));
      // Le colis logistique naît au passage à « Prête à être collectée » : il devient alors éligible à une mission.
      // Synchronisation au mieux : elle ne doit jamais faire échouer l'action vendeur.
      if (action === "ready" && r.ok && d.delivery) {
        try { registerParcelForReadyOrder(M, d.delivery.service, u, sellerOrderId); } catch { /* ignoré */ }
      }
      return done(fromResult(r));
    }
  }

  // ───── admin ─────
  if (path.startsWith("/api/v1/admin/")) {
    const u = need(); if ("status" in u) return done(u);
    const rid = (re: RegExp) => { const mm = re.exec(path); return mm ? decodeURIComponent(mm[1]!) : null; };
    const lim = pick<{ limit?: number; offset?: number }>({ limit: num(q["limit"]), offset: num(q["offset"]) });
    let id: string | null;
    // Synthèse
    if (route === "GET /api/v1/admin/summary") {
      const r = M.adminSummary(u, pick({ from: num(q["from"]), to: num(q["to"]) }));
      if (!r.ok) return done(fromResult(r));
      return done(json(200, { ...r.value, cases: (await d.opsSummary?.(u)) ?? null }));
    }
    // Vendeurs
    if (route === "GET /api/v1/admin/sellers") return done(fromResult(M.adminSellers(u, pick({ q: q["q"]?.slice(0, 100), status: q["status"], sort: q["sort"], ...lim }))));
    if ((id = rid(/^\/api\/v1\/admin\/sellers\/([^/]+)$/)) && method === "GET") return done(fromResult(M.adminSeller(u, id)));
    if ((id = rid(/^\/api\/v1\/admin\/sellers\/([^/]+)\/decision$/)) && method === "POST")
      return done(fromResult(M.adminDecideStore(u, id, pick({ decision: s(body["decision"]), reason: s(body["reason"]), expectedStatus: s(body["expectedStatus"]) || undefined }) as { decision: string })));
    if (route === "GET /api/v1/admin/stores") return done(fromResult(M.adminStores(u)));
    if ((id = rid(/^\/api\/v1\/admin\/stores\/([^/]+)\/status$/)) && method === "POST") return done(fromResult(M.adminSetStore(u, id, s(body["status"]) as StoreStatus, s(body["reason"]) || undefined)));
    // Catalogue
    if (route === "GET /api/v1/admin/catalog") return done(fromResult(M.adminCatalog(u, pick({ q: q["q"]?.slice(0, 100), moderation: q["moderation"], storeId: q["storeId"], category: q["category"], incomplete: q["incomplete"] === "1" ? true : undefined, sort: q["sort"], ...lim }))));
    if ((id = rid(/^\/api\/v1\/admin\/catalog\/([^/]+)$/)) && method === "GET") return done(fromResult(M.adminProduct(u, id)));
    if (route === "GET /api/v1/admin/categories") return done(fromResult(M.adminCategories(u)));
    if (route === "POST /api/v1/admin/categories") return done(fromResult(M.adminCreateCategory(u, { name: s(body["name"]), parentId: typeof body["parentId"] === "string" ? body["parentId"] : null, ...(typeof body["order"] === "number" ? { order: body["order"] } : {}), reason: s(body["reason"]) }), 201));
    if ((id = rid(/^\/api\/v1\/admin\/categories\/([^/]+)$/)) && method === "PATCH")
      return done(fromResult(M.adminUpdateCategory(u, id, { ...(typeof body["name"] === "string" ? { name: body["name"] } : {}), ...(typeof body["active"] === "boolean" ? { active: body["active"] } : {}), ...(typeof body["order"] === "number" ? { order: body["order"] } : {}), reason: s(body["reason"]) })));
    if (route === "GET /api/v1/admin/products") return done(fromResult(M.adminProducts(u, (q["moderation"] as Moderation | undefined) || undefined)));
    if ((id = rid(/^\/api\/v1\/admin\/products\/([^/]+)\/moderate$/)) && method === "POST")
      return done(fromResult(M.adminModerate(u, id, s(body["decision"]) as "APPROVED", s(body["note"]), typeof body["expectedUpdatedAt"] === "number" ? body["expectedUpdatedAt"] : undefined)));
    // Commandes
    if (route === "GET /api/v1/admin/orders") return done(fromResult(M.adminOrderList(u, pick({ q: q["q"]?.slice(0, 100), state: q["state"], payment: q["payment"], storeId: q["storeId"], problem: q["problem"] === "1" ? true : undefined, from: num(q["from"]), to: num(q["to"]), ...lim }))));
    if ((id = rid(/^\/api\/v1\/admin\/orders\/([^/]+)$/)) && method === "GET") return done(fromResult(M.adminOrder(u, id)));
    if ((id = rid(/^\/api\/v1\/admin\/orders\/([^/]+)\/escalate$/)) && method === "POST") return done(fromResult(M.adminEscalateOrder(u, id, s(body["reason"]))));
    // Finances (lecture seule) et logistique
    if (route === "GET /api/v1/admin/payments") return done(fromResult(M.adminPayments(u, pick({ q: q["q"]?.slice(0, 100), status: q["status"], view: q["view"], ...lim }))));
    if (route === "GET /api/v1/admin/finance") return done(fromResult(M.adminFinance(u)));
    if (route === "GET /api/v1/admin/settlements") return done(fromResult(M.adminSettlements(u, pick({ status: q["status"], sellerId: q["sellerId"] }))));
    if ((m = /^\/api\/v1\/admin\/settlements\/([^/]+)\/(approve|transmit|markPaid|markFailed|retry|cancel)$/.exec(path)) && method === "POST")
      return done(fromResult(M.adminSettlementAction(u, decodeURIComponent(m[1]!), m[2]!, { providerReference: body["providerReference"], reason: body["reason"] })));
    if ((id = rid(/^\/api\/v1\/admin\/seller-orders\/([^/]+)\/refund$/)) && method === "POST")
      return done(fromResult(M.adminPrepareRefund(u, id, body["amountMinor"], body["reason"])));
    if (route === "GET /api/v1/admin/claims") return done(fromResult(M.adminClaims(u, lim)));
    if (route === "GET /api/v1/admin/logistics") return done(fromResult(M.adminLogistics(u, pick({ filter: q["filter"], ...lim }))));
    // Accès du personnel
    if (route === "GET /api/v1/admin/staff") return done(fromResult(M.adminStaff(u)));
    if ((id = rid(/^\/api\/v1\/admin\/staff\/([^/]+)$/)) && method === "PATCH")
      return done(fromResult(M.adminSetStaff(u, id, pick({ staffRole: body["staffRole"] === null ? null : typeof body["staffRole"] === "string" ? body["staffRole"] : undefined, disabled: typeof body["disabled"] === "boolean" ? body["disabled"] : undefined, reason: s(body["reason"]) }))));
    // Journal d'audit
    if (route === "GET /api/v1/admin/audit") {
      const x = M.adminStaffCan(u, "audit.view");
      if (!x.ok) return done(fromResult(x));
      if (!d.audit) return done(err(404, "NOT_FOUND", "Journal indisponible"));
      return done(json(200, await d.audit.list(pick({ actor: q["actor"], action: q["action"], subject: q["subject"], ...lim }))));
    }
    // Rapprochement prestataire (relevé fourni manuellement : aucun appel PSP)
    if (route === "GET /api/v1/admin/reconciliation") return done(fromResult(M.adminReconciliation(u, lim)));
    if (route === "POST /api/v1/admin/reconciliation") return done(fromResult(M.adminReconcile(u, { provider: body["provider"], periodStart: body["periodStart"], periodEnd: body["periodEnd"], lines: body["lines"] }), 201));
    if ((m = /^\/api\/v1\/admin\/reconciliation\/([^/]+)\/resolve$/.exec(path)) && method === "POST")
      return done(fromResult(M.adminReconciliationResolve(u, decodeURIComponent(m[1]!), s(body["providerReference"]), s(body["kind"]), body["action"], body["note"])));
    if ((id = rid(/^\/api\/v1\/admin\/orders\/([^/]+)\/holds$/)) && method === "GET") return done(fromResult(M.orderHolds(u, id)));
    return done(err(404, "NOT_FOUND", "Route inconnue"));
  }

  // ───── MODE TEST (inexistant en production) ─────
  if (isDev && d.test) {
    const u = need(); if ("status" in u) return done(u);
    // Simule la réponse du prestataire en passant par le MÊME chemin que le vrai webhook (signature, dédoublonnage).
    if ((m = /^\/dev\/payments\/([^/]+)\/simulate$/.exec(path)) && method === "POST") {
      const orderId = decodeURIComponent(m[1]!);
      const own = M.getOrderFor(u, orderId);
      if (!own.ok) return done(fromResult(own));
      const pay = d.payments.get(`pay_${orderId}`);
      if (!pay) return done(err(404, "NOT_FOUND", "Paiement introuvable"));
      const success = s(body["outcome"]) !== "failure";
      const { body: raw, signature } = d.test.provider.signedWebhook({
        providerEventId: `dev_${orderId}_${success ? "ok" : "ko"}`, type: success ? "payment.succeeded" : "payment.failed",
        providerReference: pay.providerReference, amount: pay.amount, currency: pay.currency, sequence: 1, occurredAt: new Date(d.test.now()).toISOString(),
      });
      const out = d.finance ? await M.handlePaymentWebhook(raw, signature) : d.payments.handleWebhook(raw, signature);
      if (out.status === "APPLIED" && !d.finance) d.applyEffects(out.effects);
      return done(json(200, { webhook: out.status, order: M.getOrderFor(u, orderId) }));
    }
    if ((m = /^\/dev\/parcels\/([^/]+)\/advance$/.exec(path)) && method === "POST") {
      if (u.role !== "ADMIN") return done(err(403, "FORBIDDEN", "Réservé aux administrateurs"));
      return done(fromResult(await M.simulateCarrierStep(decodeURIComponent(m[1]!))));
    }
  }
  return done(err(404, "NOT_FOUND", "Route inconnue"));
}
