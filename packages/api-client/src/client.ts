import type * as T from "./types.js";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ClientOptions { baseUrl?: string; fetch?: typeof fetch }

/**
 * Client HTTP centralisé : cookies de session (credentials: include), JSON, erreurs normalisées en ApiError.
 * Aucune logique métier ici : les prix, totaux et droits sont décidés par le serveur.
 */
export function createClient(opts: ClientOptions = {}) {
  const base = opts.baseUrl ?? "";
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

  async function req<R>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<R> {
    let res: Response;
    try {
      res = await f(`${base}${path}`, {
        method, credentials: "include",
        headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, "NETWORK", "Impossible de joindre le serveur. Vérifiez votre connexion.");
    }
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* corps non JSON */ }
    if (!res.ok) {
      const e = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(res.status, e?.code ?? "HTTP_ERROR", e?.message ?? `Erreur ${res.status}`);
    }
    return data as R;
  }
  const qs = (o: Record<string, string | number | boolean | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const v = "/api/v1";

  return {
    config: () => req<T.Config>("GET", `${v}/config`),
    products: (q: { search?: string; category?: string; sort?: string; limit?: number; offset?: number; minPrice?: number; maxPrice?: number; store?: string; inStock?: boolean; brand?: string; attrs?: Record<string, string> } = {}) => {
      const { attrs, ...rest } = q;
      return req<T.ProductList>("GET", `${v}/products${qs({ ...rest, ...Object.fromEntries(Object.entries(attrs ?? {}).map(([k, val]) => [`attr.${k}`, val])) })}`);
    },
    suggest: (term: string) => req<T.Suggestions>("GET", `${v}/search/suggest${qs({ q: term })}`),
    product: (id: string) => req<T.Product>("GET", `${v}/products/${encodeURIComponent(id)}`),
    categories: () => req<T.Category[]>("GET", `${v}/categories`),
    category: (slug: string) => req<T.CategoryDetail>("GET", `${v}/categories/${encodeURIComponent(slug)}`),
    taxonomy: () => req<T.TaxonomyNode[]>("GET", `${v}/taxonomy`),
    store: (slug: string) => req<T.PublicStore>("GET", `${v}/stores/${encodeURIComponent(slug)}`),
    feed: () => req<T.CatalogFeed>("GET", `${v}/catalog/feed`),
    quote: (items: Array<{ productId: string; quantity: number }>) => req<T.Quote>("POST", `${v}/cart/quote`, { items }),

    me: () => req<{ user: T.User }>("GET", `${v}/auth/me`),
    login: (email: string, password: string) => req<{ user: T.User }>("POST", `${v}/auth/login`, { email, password }),
    register: (b: { email: string; password: string; name: string; role: "BUYER" | "SELLER"; storeName?: string; city?: string }) => req<{ user: T.User }>("POST", `${v}/auth/register`, b),
    logout: () => req<{ ok: true }>("POST", `${v}/auth/logout`),

    /** `idempotencyKey` : à conserver pour toute nouvelle tentative du même achat (double clic, réseau coupé). */
    checkout: (b: { items: Array<{ productId: string; quantity: number }>; address: T.Address }, idempotencyKey: string) =>
      req<T.Order>("POST", `${v}/orders`, b, { "idempotency-key": idempotencyKey }),
    orders: () => req<T.Order[]>("GET", `${v}/orders`),
    order: (id: string) => req<T.Order>("GET", `${v}/orders/${encodeURIComponent(id)}`),
    openClaim: (parcelId: string, reason: string) => req<T.Claim>("POST", `${v}/claims`, { parcelId, reason }),
    claims: () => req<T.Claim[]>("GET", `${v}/claims`),

    /** Centre d'aide public (aucune connexion requise). */
    help: {
      home: () => req<T.HelpHome>("GET", `${v}/help`),
      categories: () => req<T.SupportCategories>("GET", `${v}/help/categories`),
      articles: (f: { group?: T.HelpGroup; q?: string } = {}) => req<T.HelpArticle[]>("GET", `${v}/help/articles${qs({ ...f })}`),
      article: (slug: string) => req<T.HelpArticle>("GET", `${v}/help/articles/${encodeURIComponent(slug)}`),
    },

    /** Espace client : ouvrir et suivre ses dossiers de support. */
    support: {
      categories: () => req<T.SupportCategories>("GET", `${v}/support/categories`),
      tickets: (f: { open?: boolean; limit?: number; offset?: number } = {}) => req<T.SupportTicketSummary[]>("GET", `${v}/support/tickets${qs({ ...f })}`),
      ticket: (id: string) => req<{ ticket: T.SupportTicketDetail }>("GET", `${v}/support/tickets/${encodeURIComponent(id)}`),
      create: (b: T.CreateTicketBody) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/support/tickets`, b),
      message: (id: string, b: { body: string; attachments?: T.SupportAttachmentInput[] }) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/support/tickets/${encodeURIComponent(id)}/messages`, b),
      confirm: (id: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/support/tickets/${encodeURIComponent(id)}/confirm`, {}),
      reopen: (id: string, reason: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/support/tickets/${encodeURIComponent(id)}/reopen`, { reason }),
      withdraw: (id: string, reason: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/support/tickets/${encodeURIComponent(id)}/withdraw`, { reason }),
      attachment: (ticketId: string, attachmentId: string) => req<{ attachment: { id: string; filename: string; mime: string; dataBase64: string } }>("GET", `${v}/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`),
    },

    seller: {
      me: () => req<T.SellerProfile>("GET", `${v}/seller/me`),
      updateStore: (b: T.StoreProfileInput) => req<{ store: T.Store }>("PATCH", `${v}/seller/store`, b),
      summary: (r: { from?: number; to?: number } = {}) => req<T.SellerSummary>("GET", `${v}/seller/summary${qs(r)}`),
      products: () => req<T.OwnProduct[]>("GET", `${v}/seller/products`),
      catalog: (r: T.CatalogQuery = {}) => req<T.CatalogPage>("GET", `${v}/seller/catalog${qs({ ...r })}`),
      product: (id: string) => req<T.OwnProduct & { moves: T.StockMove[] }>("GET", `${v}/seller/products/${encodeURIComponent(id)}`),
      createProduct: (b: T.ProductInput) => req<T.OwnProduct>("POST", `${v}/seller/products`, b),
      updateProduct: (id: string, b: Partial<T.ProductInput>) => req<T.OwnProduct>("PATCH", `${v}/seller/products/${encodeURIComponent(id)}`, b),
      uploadProductImage: (id: string, dataUrl: string, alt = "") => req<T.OwnProduct>("POST", `${v}/seller/products/${encodeURIComponent(id)}/images`, { dataUrl, alt }),
      reorderProductImages: (id: string, images: T.ProductImage[]) => req<T.OwnProduct>("PATCH", `${v}/seller/products/${encodeURIComponent(id)}/images`, { images }),
      deleteProductImage: (id: string, url: string) => req<T.OwnProduct>("DELETE", `${v}/seller/products/${encodeURIComponent(id)}/images`, { url }),
      bulk: (ids: string[], action: "publish" | "unpublish") => req<{ changed: number; unchanged: number; notFound: number }>("POST", `${v}/seller/products/bulk`, { ids, action }),
      importProducts: (rows: Array<Record<string, unknown>>, dryRun: boolean) => req<T.ImportResult>("POST", `${v}/seller/products/import`, { rows, dryRun }),
      stock: (r: { level?: string; q?: string } = {}) => req<T.StockOverview>("GET", `${v}/seller/stock${qs(r)}`),
      adjustStock: (id: string, onHand: number, reason: string) => req<T.OwnProduct>("POST", `${v}/seller/products/${encodeURIComponent(id)}/stock`, { onHand, reason }),
      stockMoves: (r: { productId?: string; limit?: number; offset?: number } = {}) => req<{ total: number; items: T.StockMove[] }>("GET", `${v}/seller/stock/moves${qs(r)}`),
      orders: (r: { state?: string; q?: string } = {}) => req<T.SellerOrder[]>("GET", `${v}/seller/orders${qs(r)}`),
      order: (id: string) => req<T.SellerOrderDetail>("GET", `${v}/seller/orders/${encodeURIComponent(id)}`),
      act: (id: string, action: T.SellerAction, reason?: string) =>
        req<T.SellerOrder>("POST", `${v}/seller/orders/${encodeURIComponent(id)}/${action}`, reason ? { reason } : {}),
      finance: () => req<T.Finance>("GET", `${v}/seller/finance`),
      /** Colis reversables/bloqués et lots de reversement du vendeur (aucun paiement réel : lot à confirmer par le staff financier). */
      payouts: () => req<T.SellerPayouts>("GET", `${v}/seller/payouts`),
      /** Ouvre une demande de reversement sur des colis éligibles (n'envoie aucun argent). */
      requestPayout: (itemIds: string[]) => req<T.SellerSettlementBatchRow>("POST", `${v}/seller/payouts`, { itemIds }),
      transactions: (r: { kind?: string; from?: number; to?: number; limit?: number; offset?: number } = {}) => req<{ total: number; items: T.SellerTransaction[]; currency: string }>("GET", `${v}/seller/finance/transactions${qs(r)}`),
      claims: () => req<T.SellerClaim[]>("GET", `${v}/seller/claims`),
      /** Dossiers de support qui concernent une commande de la boutique (lecture seule + réponse). */
      support: {
        list: (f: { limit?: number; offset?: number } = {}) => req<T.SupportTicketSummary[]>("GET", `${v}/seller/support${qs({ ...f })}`),
        all: (f: { limit?: number; offset?: number } = {}) => req<T.SupportTicketSummary[]>("GET", `${v}/seller/support/tickets${qs({ ...f })}`),
        ticket: (id: string) => req<{ ticket: T.SupportTicketDetail }>("GET", `${v}/seller/support/tickets/${encodeURIComponent(id)}`),
        message: (id: string, body: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/seller/support/tickets/${encodeURIComponent(id)}/messages`, { body }),
        escalate: (id: string, reason: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/seller/support/tickets/${encodeURIComponent(id)}/escalate`, { reason }),
      },
    },

    admin: {
      summary: (range?: { from?: number; to?: number }) => req<T.AdminSummary>("GET", `${v}/admin/summary${qs({ ...range })}`),
      sellers: (f: Record<string, string | number | undefined> = {}) => req<T.AdminSellerList>("GET", `${v}/admin/sellers${qs(f)}`),
      seller: (id: string) => req<T.AdminSellerDetail>("GET", `${v}/admin/sellers/${encodeURIComponent(id)}`),
      decideSeller: (id: string, decision: T.StoreDecision, reason?: string, expectedStatus?: T.StoreStatus) =>
        req<T.Store>("POST", `${v}/admin/sellers/${encodeURIComponent(id)}/decision`, { decision, reason, expectedStatus }),
      stores: () => req<T.Store[]>("GET", `${v}/admin/stores`),
      setStore: (id: string, status: T.StoreStatus) => req<T.Store>("POST", `${v}/admin/stores/${encodeURIComponent(id)}/status`, { status }),
      categories: () => req<T.AdminCategoryList>("GET", `${v}/admin/categories`),
      createCategory: (b: { name: string; parentId?: string | null; order?: number; reason?: string }) => req<T.AdminCategory>("POST", `${v}/admin/categories`, b),
      updateCategory: (id: string, b: { name?: string; active?: boolean; order?: number; reason?: string }) => req<T.AdminCategory>("PATCH", `${v}/admin/categories/${encodeURIComponent(id)}`, b),
      catalog: (f: Record<string, string | number | undefined> = {}) => req<T.AdminCatalogList>("GET", `${v}/admin/catalog${qs(f)}`),
      product: (id: string) => req<T.AdminProductDetail>("GET", `${v}/admin/catalog/${encodeURIComponent(id)}`),
      products: (moderation?: T.Moderation) => req<T.OwnProduct[]>("GET", `${v}/admin/products${qs({ moderation })}`),
      moderate: (id: string, decision: "APPROVED" | "REJECTED", note?: string, expectedUpdatedAt?: number) =>
        req<T.OwnProduct>("POST", `${v}/admin/products/${encodeURIComponent(id)}/moderate`, { decision, note, expectedUpdatedAt }),
      orders: (f: Record<string, string | number | undefined> = {}) => req<T.AdminOrderList>("GET", `${v}/admin/orders${qs(f)}`),
      order: (id: string) => req<T.AdminOrderDetail>("GET", `${v}/admin/orders/${encodeURIComponent(id)}`),
      escalate: (id: string, reason: string) => req<{ escalated: true }>("POST", `${v}/admin/orders/${encodeURIComponent(id)}/escalate`, { reason }),
      payments: (f: Record<string, string | number | undefined> = {}) => req<T.AdminPaymentList>("GET", `${v}/admin/payments${qs(f)}`),
      finance: () => req<T.AdminFinance>("GET", `${v}/admin/finance`),
      /** Lots de reversement vendeurs (gouvernance : approve/transmit/markPaid exigent une preuve). */
      settlements: (f: { status?: T.SettlementBatchStatus; sellerId?: string } = {}) => req<T.AdminSettlementList>("GET", `${v}/admin/settlements${qs({ ...f })}`),
      settlementAction: (id: string, action: "approve" | "transmit" | "markPaid" | "markFailed" | "retry" | "cancel", b: { providerReference?: string; reason?: string } = {}) =>
        req<T.AdminSettlementBatch>("POST", `${v}/admin/settlements/${encodeURIComponent(id)}/${action}`, b),
      /** Prépare (réserve) un remboursement sur un colis ; le prestataire confirme ensuite par webhook. */
      prepareRefund: (sellerOrderId: string, amountMinor: number, reason: string) =>
        req<T.RefundPreparation>("POST", `${v}/admin/seller-orders/${encodeURIComponent(sellerOrderId)}/refund`, { amountMinor, reason }),
      orderHolds: (orderId: string) => req<{ orderId: string; holds: string[] }>("GET", `${v}/admin/orders/${encodeURIComponent(orderId)}/holds`),
      /** Rapprochement : relevé prestataire fourni par l'opérateur (aucun appel PSP). */
      reconciliation: {
        list: (f: { limit?: number; offset?: number } = {}) => req<T.AdminReconciliationList>("GET", `${v}/admin/reconciliation${qs({ ...f })}`),
        upload: (b: T.ReconciliationUploadBody) => req<T.AdminReconciliationRun>("POST", `${v}/admin/reconciliation`, b),
        resolve: (id: string, b: T.ReconciliationResolveBody) => req<T.AdminReconciliationRun>("POST", `${v}/admin/reconciliation/${encodeURIComponent(id)}/resolve`, b),
      },
      claims: (f: Record<string, string | number | undefined> = {}) => req<T.Paged<T.AdminClaim>>("GET", `${v}/admin/claims${qs(f)}`),
      logistics: (f: Record<string, string | number | undefined> = {}) => req<T.AdminLogistics>("GET", `${v}/admin/logistics${qs(f)}`),
      staff: () => req<T.AdminStaff>("GET", `${v}/admin/staff`),
      setStaff: (id: string, patch: { staffRole?: T.StaffRole | null; disabled?: boolean; reason: string }) => req<{ id: string }>("PATCH", `${v}/admin/staff/${encodeURIComponent(id)}`, patch),
      audit: (f: Record<string, string | number | undefined> = {}) => req<T.AuditPage>("GET", `${v}/admin/audit${qs(f)}`),
      /** Console support : file de travail, dossiers, médiation et base d'aide. Permissions `claims.view` / `cases.handle`. */
      support: {
        stats: (f: { storeId?: string } = {}) => req<T.SupportStats>("GET", `${v}/admin/support/stats${qs(f)}`),
        queue: (f: Record<string, string | number | undefined> = {}) => req<T.SupportTicketSummary[]>("GET", `${v}/admin/support/queue${qs(f)}`),
        tickets: (f: Record<string, string | number | undefined> = {}) => req<T.SupportTicketSummary[]>("GET", `${v}/admin/support/tickets${qs(f)}`),
        ticket: (id: string) => req<{ ticket: T.SupportTicketDetail }>("GET", `${v}/admin/support/tickets/${encodeURIComponent(id)}`),
        assign: (id: string, assigneeId?: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/assign`, assigneeId ? { assigneeId } : {}),
        action: (id: string, action: T.TicketAction, b: { message?: string; reason?: string } = {}) =>
          req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/actions`, { action, ...b }),
        escalate: (id: string, reason: string, to?: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/escalate`, { reason, ...(to ? { to } : {}) }),
        decision: (id: string, b: { type: T.DecisionType; rationale: string; reviewed?: string[]; refundMinor?: number; confirmation?: "REQUIRED" | "NONE" }) =>
          req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/decisions`, b),
        approveDecision: (id: string, decisionId: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/decisions/${encodeURIComponent(decisionId)}/approve`, {}),
        executeDecision: (id: string, decisionId: string, reference: string) => req<{ ticket: T.SupportTicketDetail }>("POST", `${v}/admin/support/tickets/${encodeURIComponent(id)}/decisions/${encodeURIComponent(decisionId)}/execute`, { reference }),
        articles: (f: { group?: T.HelpGroup } = {}) => req<T.HelpArticle[]>("GET", `${v}/admin/support/articles${qs({ ...f })}`),
        createArticle: (b: { slug: string; title: string; group: T.HelpGroup; summary: string; body: string; relatedCategoryIds?: string[]; tags?: string[]; published?: boolean }) =>
          req<T.HelpArticle>("POST", `${v}/admin/support/articles`, b),
        setArticlePublished: (id: string, published: boolean) => req<T.HelpArticle>("POST", `${v}/admin/support/articles/${encodeURIComponent(id)}/publish`, { published }),
      },
      cases: () => req<T.OpsCase[]>("GET", `/ops/queue`),
      caseAction: (id: string, action: "claim" | "release" | "wait" | "resolve" | "approve" | "reject", body: Record<string, string> = {}) =>
        req<T.OpsCase>("POST", `/ops/cases/${encodeURIComponent(id)}/${action}`, body),

      /** Console d'exploitation logistique (missions, colis, livreurs). Permission `logistics.view` / `logistics.manage`. */
      dispatch: {
        overview: () => req<T.DeliveryOverview>("GET", `${v}/admin/logistics/overview`),
        events: () => req<T.LogisticsEvent[]>("GET", `${v}/admin/logistics/events`),
        drivers: (f: Record<string, string | number | undefined> = {}) => req<T.LogisticsDriver[]>("GET", `${v}/admin/logistics/drivers${qs(f)}`),
        driver: (id: string) => req<T.LogisticsDriver>("GET", `${v}/admin/logistics/drivers/${encodeURIComponent(id)}`),
        registerDriver: (b: { name: string; phone: string; email: string; password: string; vehicle?: T.VehicleType; capacity?: number; zoneIds?: string[] }) =>
          req<T.LogisticsDriver>("POST", `${v}/admin/logistics/drivers`, b),
        decideDriver: (id: string, decision: "VERIFIED" | "REJECTED") => req<T.LogisticsDriver>("POST", `${v}/admin/logistics/drivers/${encodeURIComponent(id)}/decision`, { decision }),
        linkDriverAccount: (id: string, account: string | null | { accountEmail?: string; accountId?: string | null }) =>
          req<T.LogisticsDriver>("POST", `${v}/admin/logistics/drivers/${encodeURIComponent(id)}/account`,
            typeof account === "string" || account === null ? { accountId: account } : account),
        setDriverAvailability: (id: string, status: "AVAILABLE" | "UNAVAILABLE" | "SUSPENDED") =>
          req<T.LogisticsDriver>("POST", `${v}/admin/logistics/drivers/${encodeURIComponent(id)}/availability`, { status }),
        parcels: (f: Record<string, string | number | undefined> = {}) => req<T.LogisticsParcel[]>("GET", `${v}/admin/logistics/parcels${qs(f)}`),
        parcel: (id: string) => req<T.LogisticsParcel>("GET", `${v}/admin/logistics/parcels/${encodeURIComponent(id)}`),
        registerParcel: (b: T.RegisterParcelBody) => req<T.LogisticsParcel>("POST", `${v}/admin/logistics/parcels`, b, {}),
        missions: (f: Record<string, string | number | undefined> = {}) => req<T.LogisticsMission[]>("GET", `${v}/admin/logistics/missions${qs(f)}`),
        mission: (id: string) => req<T.LogisticsMission>("GET", `${v}/admin/logistics/missions/${encodeURIComponent(id)}`),
        createMission: (b: T.CreateMissionBody) => req<T.CreatedMission>("POST", `${v}/admin/logistics/missions`, b),
        assignMission: (id: string, driverId: string) => req<T.LogisticsMission>("POST", `${v}/admin/logistics/missions/${encodeURIComponent(id)}/assign`, { driverId }),
        reassignMission: (id: string, driverId: string) => req<T.LogisticsMission>("POST", `${v}/admin/logistics/missions/${encodeURIComponent(id)}/reassign`, { driverId }),
        cancelMission: (id: string, reason: string) => req<T.LogisticsMission>("POST", `${v}/admin/logistics/missions/${encodeURIComponent(id)}/cancel`, { reason }),
        incidents: (f: Record<string, string | number | undefined> = {}) => req<T.LogisticsIncident[]>("GET", `${v}/admin/logistics/incidents${qs(f)}`),
        resolveIncident: (id: string, note: string) => req<T.LogisticsIncident>("POST", `${v}/admin/logistics/incidents/${encodeURIComponent(id)}/resolve`, { note }),
      },
    },

    /** Application livreur : le compte connecté doit être relié à un livreur vérifié (décision serveur). */
    driver: {
      me: () => req<{ driver: T.LogisticsDriver; missions: T.LogisticsMission[] }>("GET", `${v}/driver/me`),
      availability: (status: "AVAILABLE" | "UNAVAILABLE") => req<T.LogisticsDriver>("POST", `${v}/driver/availability`, { status }),
      missions: () => req<T.LogisticsMission[]>("GET", `${v}/driver/missions`),
      mission: (id: string) => req<T.DriverMissionDetail>("GET", `${v}/driver/missions/${encodeURIComponent(id)}`),
      incidents: () => req<T.LogisticsIncident[]>("GET", `${v}/driver/incidents`),
      accept: (id: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/accept`, {}),
      reject: (id: string, reason: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/reject`, { reason }),
      arrive: (id: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/arrive`, {}),
      pickup: (id: string, scannedParcelIds: string[], missingParcelIds: string[] = []) =>
        req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/pickup`, { scannedParcelIds, missingParcelIds }),
      depart: (id: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/depart`, {}),
      complete: (id: string, code: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/complete`, { code }),
      fail: (id: string, reason: T.FailureReason, note: string) => req<T.LogisticsMission>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/fail`, { reason, note }),
      reportIncident: (id: string, kind: T.IncidentKind, note: string, parcelId?: string) =>
        req<T.LogisticsIncident>("POST", `${v}/driver/missions/${encodeURIComponent(id)}/incidents`, { kind, note, ...(parcelId ? { parcelId } : {}) }),
    },

    /** MODE TEST uniquement (404 sinon). */
    dev: {
      simulatePayment: (orderId: string, outcome: "success" | "failure") => req<{ webhook: string }>("POST", `/dev/payments/${encodeURIComponent(orderId)}/simulate`, { outcome }),
      advanceParcel: (parcelId: string) => req<unknown>("POST", `/dev/parcels/${encodeURIComponent(parcelId)}/advance`, {}),
    },
  };
}
export type Client = ReturnType<typeof createClient>;
