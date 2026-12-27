import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { transition, type Proof, type SellerOrderEvent, type SellerOrderState } from "@nakul/domain";
import {
  SettlementBatches,
  computeCommission,
  maxRefundableMinor,
  payoutEligibility,
  resolveReconciliationItem,
  runReconciliation,
  type CommissionRule,
  type CommissionSnapshot,
  type InternalTxn,
  type ProviderStatementLine,
  type ReconKind,
  type ReconciliationResolution,
  type ReconciliationRun,
  type SettlementBatch,
  type SettlementBatchStatus,
} from "@nakul/finance";
import { PayoutGate, RefundRegistry, holdForReconciliation, releaseFunds, reserveRefund } from "@nakul/aftersales";
import type { Inventory, ReservationStatus } from "@nakul/inventory";
import type { PaymentService, Effect, InitiateInput, Payment, PaymentPort, WebhookOutcome } from "@nakul/payments";
import { can, DRIVER_PERMISSION, permissionsOf, STAFF_ROLES, STAFF_ROLE_LABELS, type Permission, type StaffRole } from "./permissions.js";
export * from "./permissions.js";
import { DEFAULT_TAXONOMY, formatAttribute, norm, validateAttributes, type AttributeDef, type AttributeMap, type Capability, type CategoryDef } from "./taxonomy.js";
export * from "./taxonomy.js";
import type { MarketplaceStorePort } from "./store-port.js";

/**
 * Couche métier « boutique » : comptes, vendeurs, produits, commandes. Elle RÉUTILISE les services existants
 * (Inventory pour le stock, PaymentService + Ledger pour l'argent, machine d'états du domaine pour les commandes
 * vendeur) et n'en duplique aucune règle. Aucune I/O, horloge injectée.
 */

export type Role = "BUYER" | "SELLER" | "ADMIN" | "DRIVER";
export type ErrorCode =
  | "INVALID_INPUT" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT"
  | "OUT_OF_STOCK" | "INVALID_STATE" | "STORE_NOT_APPROVED";
export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (code: ErrorCode, message: string): { ok: false; code: ErrorCode; message: string } => ({ ok: false, code, message });

export interface User { id: string; email: string; name: string; role: Role; /** Rôle de personnel (comptes ADMIN uniquement). */ staffRole?: StaffRole; /** Permissions effectives (calculées côté serveur). */ permissions?: readonly Permission[] }
interface UserRec { id: string; email: string; name: string; role: Role; staffRole?: StaffRole; disabled: boolean; salt: string; hash: string }
export type StoreStatus = "PENDING" | "APPROVED" | "SUSPENDED" | "REJECTED";
export interface Store {
  id: string; slug: string; ownerId: string; name: string; city: string; status: StoreStatus;
  /** Profil professionnel renseigné par le vendeur (chaînes vides tant que non renseigné). La validation reste une décision de l'admin. */
  phone: string; description: string; address: string; pickupNote: string;
  /** Date d'inscription (ms). */
  createdAt: number;
  /** Dernière explication de l'équipe (refus, suspension, demande d'informations), visible du vendeur. */
  reviewNote: string | null;
}
/** Décision administrative sur une boutique : conservée, jamais modifiée. */
export interface StoreEvent { id: string; storeId: string; at: number; actor: string; actorName: string; kind: "APPROVE" | "REJECT" | "SUSPEND" | "REACTIVATE" | "REQUEST_INFO"; from: StoreStatus; to: StoreStatus; reason: string }
/** Décision de modération sur un produit : conservée, jamais modifiée. */
export interface ModerationEvent { id: string; productId: string; at: number; actor: string; actorName: string; decision: "APPROVED" | "REJECTED"; note: string; from: Moderation }
export type Moderation = "PENDING" | "APPROVED" | "REJECTED";
export interface ProductImage { url: string; alt: string }
export interface Product {
  id: string; slug: string; storeId: string; title: string; description: string; /** Identifiant de la catégorie (feuille) dans la taxonomie : le nom affiché en est déduit. */ categoryId: string; updatedAt: number;
  /** Marque (facultative). */ brand: string;
  /** Attributs propres à la catégorie, validés contre la taxonomie ; jamais obligatoires. */ attributes: AttributeMap;
  priceMinor: number; currency: string; published: boolean; moderation: Moderation; moderationNote: string | null;
  /** Dimensions en millimètres (les dimensions font foi pour le placement dans une pièce). */
  dimensionsMm: { length: number; width: number; height: number } | null;
  /** Référence vendeur (unique dans la boutique, facultative). */
  sku: string;
  /** Seuil d'alerte : stock disponible ≤ seuil → « stock faible ». */
  lowStockAt: number;
  /** Images produit (ordre d'affichage ; la première est la principale). */
  images: ProductImage[];
}
type ProductFields = Omit<Product, "id" | "slug" | "updatedAt" | "storeId" | "moderation" | "moderationNote" | "currency">;
/** Journal des mouvements de stock : append-only, jamais effacé par un ajustement. */
export interface StockMove { id: string; productId: string; storeId: string; at: number; kind: "INITIAL" | "ADJUSTMENT" | "SALE"; delta: number; onHandAfter: number; reason: string }
export interface Address { fullName: string; phone: string; city: string; line: string }
export interface OrderLine { productId: string; title: string; quantity: number; unitMinor: number }
export interface SellerOrder {
  id: string; orderId: string; storeId: string; state: SellerOrderState; lines: OrderLine[];
  subtotalMinor: number; deliveryMinor: number; reservationIds: string[]; settled: boolean;
  history: Array<{ state: SellerOrderState; at: number; actor: string; note?: string }>;
}
export interface Order {
  id: string; buyerId: string; address: Address; totalMinor: number; currency: string; paymentId: string;
  createdAt: number; sellerOrderIds: string[];
}
export interface Claim { id: string; sellerOrderId: string; buyerId: string; reason: string; createdAt: number }

/** Résultat de la préparation d'un remboursement : les fonds sont réaffectés, mais le prestataire doit confirmer. */
export type RefundPreparation =
  | { kind: "NOT_NEEDED"; amountMinor: number; refundableMinor: number; providerRefundOutstanding: true }
  | { kind: "RESERVED"; transactionId: string; sellerPartMinor: number; commissionPartMinor: number; replayed: boolean; amountMinor: number; refundableMinor: number; providerRefundOutstanding: true };

/** Forme persistable d'une commande (identique à `OrderRecord` de `@nakul/db`). */
export interface PersistedOrder {
  id: string; buyerId: string; address: Address; totalMinor: number; currency: string; paymentId: string;
  sellerOrderIds: string[]; createdAt: number;
}
/** Forme persistable d'une sous-commande vendeur (identique à `SellerOrderRecord` de `@nakul/db`). */
export interface PersistedSellerOrder {
  id: string; orderId: string; storeId: string; state: string; lines: OrderLine[];
  subtotalMinor: number; deliveryMinor: number; reservationIds: string[]; settled: boolean;
  history: Array<{ state: string; at: number; actor: string; note?: string }>;
}
/** Graphe complet des commandes persistées (pour hydrater le cache de lecture au démarrage). */
export interface PersistedOrderGraph {
  orders: PersistedOrder[];
  sellerOrders: PersistedSellerOrder[];
}
/** Port de persistance des commandes (implémenté par `PgOrderRepository`). */
export interface OrderStorePort {
  saveOrderGraph(order: PersistedOrder, sellerOrders: readonly PersistedSellerOrder[]): Promise<void>;
  loadAll(): Promise<PersistedOrderGraph>;
}

/** Brouillon de commande préparé (stock réservé) avant l'initiation du paiement. */
interface CheckoutDraft {
  order: Order;
  sellerOrders: SellerOrder[];
  idemKey: string;
  payment: InitiateInput;
}

export interface MarketplaceOptions {
  now: () => number;
  inventory: Inventory;
  payments: PaymentService;
  /** Port asynchrone de paiements (PostgreSQL). S'il est fourni, les mutations d'argent passent par lui et
   *  `payments` sert de cache de lecture hydraté depuis la source durable. */
  finance?: PaymentPort;
  /** Persistance durable des commandes. Si fourni, chaque écriture de commande est répliquée (PG = vérité). */
  orders?: OrderStorePort;
  /** Persistance durable du noyau boutique (comptes, sessions, boutiques, catalogue, stock). */
  store?: MarketplaceStorePort;
  commissionBps: number;
  /** Règle de commission versionnée (par défaut : dérivée de `commissionBps`). Un changement de politique
   *  s'exprime par une nouvelle règle, jamais par une réécriture du passé. */
  commissionRule?: CommissionRule;
  deliveryFeeMinor: number;
  currency: string;
  /** Au-delà de ce montant (unité mineure), un lot de reversement exige une seconde personne (quatre yeux). */
  settlementApprovalThresholdMinor?: number;
  /** Fenêtre pendant laquelle le règlement d'un colis reste « en attente » avant de devenir disponible (jours). */
  returnWindowDays?: number;
  /** Seuil en deçà duquel aucun lot de reversement n'est ouvert (unité mineure). */
  minPayoutMinor?: number;
  paymentTtlMinutes: number;
  sessionTtlMs: number;
  /** Nom du « prestataire » inscrit sur les références de paiement (ex. "fake"). */
  providerPrefix: string;
  /** Appelé quand un humain doit agir (remboursement dû, réclamation). Branché sur le Centre d'opérations. */
  /** Appelé quand le contenu public change (produit, boutique, stock) : sert à invalider le cache du storefront. */
  onCatalogChange?: (tags: string[]) => void;
  /** Journal d'audit des actions du personnel (branché sur le journal chaîné du Centre d'opérations). */
  audit?: (e: { actor: string; action: string; subject: string; detail: string }) => void;
  /** Nom de cloud Cloudinary autorisé pour les URL d'images produit. */
  cloudinaryCloudName?: string;
  /** Seuils de retard par état de colis (ms). Valeurs techniques par défaut, à valider par le métier. */
  delayMs?: Partial<Record<SellerOrderState, number>>;
  onAttention?: (c: { source: "PAYMENT" | "DISPUTE" | "SHIPMENT" | "MANUAL"; sourceId: string; kind: string; detail: string; orderId: string; amountMinor: number }) => void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Slug lisible : sans accents, minuscules, tirets. Vide si rien d'exploitable. */
export function slugify(input: string): string {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " et ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/g, "");
}
const hashPw = (pw: string, salt: string) => scryptSync(pw, salt, 64).toString("hex");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export class Marketplace {
  private readonly users = new Map<string, UserRec>();
  private readonly byEmail = new Map<string, string>();
  private readonly sessions = new Map<string, { userId: string; expiresAt: number }>();
  private readonly stores = new Map<string, Store>();
  private readonly storeEvents: StoreEvent[] = [];
  private readonly modEvents: ModerationEvent[] = [];
  private readonly taxonomy = new Map<string, CategoryDef>(DEFAULT_TAXONOMY.map((c) => [c.id, { ...c }]));
  private readonly products = new Map<string, Product>();
  private readonly orders = new Map<string, Order>();
  private readonly sellerOrders = new Map<string, SellerOrder>();
  private readonly idem = new Map<string, string>();
  private readonly claims = new Map<string, Claim>();
  private readonly stockMoves: StockMove[] = [];
  private readonly dummySalt = randomBytes(16).toString("hex");
  private readonly commissionRule: CommissionRule;
  /** Lots de reversement vendeurs (gouvernance : création → approbation → transmission → payé). */
  private readonly batches: SettlementBatches;
  /** Verrous de reversement (réclamation, rapprochement) : bloquent la libération des fonds. */
  private readonly gate = new PayoutGate();
  /** Plafond global de remboursement par commande (retours + litiges cumulés). */
  private readonly refundAllocations = new RefundRegistry();
  /** Runs de rapprochement prestataire, en mémoire comme tout le reste du système. */
  private readonly reconRuns = new Map<string, ReconciliationRun>();
  private seq = 0;
  private readonly pendingWrites: Promise<void>[] = [];
  private readonly writeFailures: unknown[] = [];
  private background<T>(p: Promise<T>): void { this.pendingWrites.push(p.then(() => undefined, (error) => { this.writeFailures.push(error); })); }
  /** Attend que les écritures durables en cours (best-effort) soient terminées. */
  async flush(): Promise<void> {
    await Promise.all(this.pendingWrites.splice(0));
    if (this.writeFailures.length > 0) throw this.writeFailures.splice(0)[0];
  }

  constructor(private readonly o: MarketplaceOptions) {
    this.commissionRule = o.commissionRule ?? {
      id: "platform-default",
      version: 1,
      effectiveFrom: 0,
      rateBps: o.commissionBps,
      fixedMinor: 0,
      currency: o.currency,
      basis: "ITEM_SUBTOTAL",
      scope: {},
    };
    this.batches = new SettlementBatches(
      o.settlementApprovalThresholdMinor !== undefined ? { approvalThresholdMinor: o.settlementApprovalThresholdMinor } : {},
    );
  }

  private id(prefix: string) { return `${prefix}_${randomUUID().slice(0, 8)}${(++this.seq).toString(36)}`; }

  // ───────────── comptes & sessions ─────────────
  register(input: { email: string; password: string; name: string; role: "BUYER" | "SELLER"; storeName?: string; city?: string }): Result<User> {
    const email = input.email.trim().toLowerCase();
    if (!EMAIL.test(email)) return fail("INVALID_INPUT", "Adresse e-mail invalide");
    if (input.password.length < 8 || input.password.length > 200) return fail("INVALID_INPUT", "Mot de passe : 8 caractères minimum");
    if (!input.name.trim() || input.name.length > 100) return fail("INVALID_INPUT", "Nom obligatoire");
    if (input.role !== "BUYER" && input.role !== "SELLER") return fail("INVALID_INPUT", "Rôle invalide");
    if (input.role === "SELLER" && !input.storeName?.trim()) return fail("INVALID_INPUT", "Nom de boutique obligatoire");
    if (this.byEmail.has(email)) return fail("CONFLICT", "Cette adresse est déjà utilisée");
    const user = this.createUser(email, input.password, input.name.trim(), input.role);
    if (input.role === "SELLER") this.createStore(user.id, input.storeName!.trim(), (input.city ?? "").trim() || "Dakar", "PENDING");
    return ok(user);
  }

  /** Création directe (jeu d'essai, amorçage admin). Ne passe pas par la validation d'inscription publique. */
  createUser(email: string, password: string, name: string, role: Role, staffRole?: StaffRole): User {
    const salt = randomBytes(16).toString("hex");
    // Un compte ADMIN sans rôle de personnel explicite n'a aucune permission.
    const u: UserRec = { id: this.id("usr"), email, name, role, ...(role === "ADMIN" && staffRole ? { staffRole } : {}), disabled: false, salt, hash: hashPw(password, salt) };
    this.users.set(u.id, u);
    this.byEmail.set(email, u.id);
    this.persistUser(u);
    return pub(u);
  }

  createStore(ownerId: string, name: string, city: string, status: StoreStatus): Store {
    const s: Store = { id: this.id("sto"), slug: this.uniqueSlug(name, "boutique", (x) => [...this.stores.values()].some((t) => t.slug === x)), ownerId, name, city, status, phone: "", description: "", address: "", pickupNote: "", createdAt: this.o.now(), reviewNote: null };
    this.stores.set(s.id, s);
    this.persistStore(s);
    return s;
  }

  /** Slug stable et unique : base lisible, suffixe numérique en cas de collision. Ne change jamais après création. */
  private uniqueSlug(title: string, fallback: string, taken: (slug: string) => boolean): string {
    const base = slugify(title) || fallback;
    let slug = base;
    for (let n = 2; taken(slug); n++) slug = `${base}-${n}`;
    return slug;
  }

  /** Retourne un jeton de session opaque (stocké haché côté serveur). */
  login(emailRaw: string, password: string): Result<{ token: string; user: User }> {
    const u = this.users.get(this.byEmail.get(emailRaw.trim().toLowerCase()) ?? "");
    // Même coût de calcul que l'e-mail existe ou non (pas d'énumération de comptes par le temps de réponse).
    const computed = Buffer.from(hashPw(password, u?.salt ?? this.dummySalt), "hex");
    const expected = Buffer.from(u?.hash ?? "00".repeat(64), "hex");
    if (!u || u.disabled || !timingSafeEqual(computed, expected)) return fail("UNAUTHENTICATED", "Identifiants incorrects");
    const token = randomBytes(32).toString("base64url");
    const h = sha(token);
    const expiresAt = this.o.now() + this.o.sessionTtlMs;
    this.sessions.set(h, { userId: u.id, expiresAt });
    if (this.o.store) this.background(this.o.store.saveSession(h, u.id, expiresAt));
    return ok({ token, user: pub(u) });
  }

  logout(token: string | undefined) {
    if (!token) return;
    const h = sha(token);
    this.sessions.delete(h);
    if (this.o.store) this.background(this.o.store.deleteSession(h));
  }

  authenticate(token: string | undefined): User | null {
    if (!token) return null;
    const s = this.sessions.get(sha(token));
    if (!s) return null;
    if (s.expiresAt <= this.o.now()) { this.sessions.delete(sha(token)); return null; }
    const u = this.users.get(s.userId);
    return u && !u.disabled ? pub(u) : null;
  }

  storeOf(userId: string): Store | undefined {
    return [...this.stores.values()].find((s) => s.ownerId === userId);
  }

  // ───────────── catalogue public ─────────────
  private visible(p: Product): boolean {
    return p.published && p.moderation === "APPROVED" && this.stores.get(p.storeId)?.status === "APPROVED";
  }
  private view(p: Product) {
    const s = this.stores.get(p.storeId)!;
    return {
      id: p.id, slug: p.slug, title: p.title, description: p.description, category: this.catName(p), categorySlug: p.categoryId, categoryPath: this.pathOf(p.categoryId), categoryIcon: this.taxonomy.get(p.categoryId)?.icon ?? "box", brand: p.brand, priceMinor: p.priceMinor, currency: p.currency,
      attributes: this.attributeList(p), experiences: this.experiencesOf(p),
      dimensionsMm: p.dimensionsMm, available: this.o.inventory.available(p.id), updatedAt: p.updatedAt, images: p.images, store: { id: s.id, slug: s.slug, name: s.name, city: s.city },
    };
  }

  /**
   * Liste publique filtrée côté serveur. Pertinence (recherche) : titre > description ; à pertinence égale, ordre du catalogue.
   * Les facettes (fourchette de prix, vendeurs) décrivent le périmètre « recherche + catégorie », avant les filtres de prix/vendeur/stock,
   * pour que l'interface puisse proposer des choix qui existent réellement.
   */
  listProducts(q: { search?: string; category?: string; sort?: string; limit?: number; offset?: number; minPrice?: number; maxPrice?: number; store?: string; inStock?: boolean; brand?: string; attrs?: Record<string, string> }) {
    const terms = norm(q.search ?? "").split(" ").filter(Boolean);
    let items = [...this.products.values()].filter((p) => this.visible(p));
    const cat = q.category ? this.resolveCategory(q.category) : undefined;
    if (q.category) items = cat ? items.filter((p) => this.inCategory(p.categoryId, cat.id)) : [];
    // Pertinence : chaque mot doit figurer quelque part (titre, marque, catégorie, description, attributs). Titre > marque/catégorie > reste.
    const score = (p: Product): number => {
      if (terms.length === 0) return 0;
      const title = norm(p.title), meta = norm(`${p.brand} ${this.catName(p)}`), rest = norm(`${p.description} ${Object.values(p.attributes).join(" ")}`);
      let total = 0;
      for (const t of terms) {
        const w = title.includes(t) ? 3 : meta.includes(t) ? 2 : rest.includes(t) ? 1 : 0;
        if (w === 0) return -1;
        total += w;
      }
      return total;
    };
    if (terms.length) items = items.filter((p) => score(p) >= 0);
    const scope = items;
    const defs = cat ? this.attributeDefs(cat.id).filter((d) => d.filterable && (d.type === "enum" || d.type === "boolean")) : [];
    const facets = {
      priceMinMinor: scope.length ? Math.min(...scope.map((p) => p.priceMinor)) : null,
      priceMaxMinor: scope.length ? Math.max(...scope.map((p) => p.priceMinor)) : null,
      stores: [...scope.reduce((m, p) => {
        const st = this.stores.get(p.storeId);
        if (st) m.set(st.slug, { slug: st.slug, name: st.name, count: (m.get(st.slug)?.count ?? 0) + 1 });
        return m;
      }, new Map<string, { slug: string; name: string; count: number }>()).values()].sort((a, b) => a.name.localeCompare(b.name, "fr")),
      brands: [...scope.reduce((m, p) => { if (p.brand) m.set(p.brand, (m.get(p.brand) ?? 0) + 1); return m; }, new Map<string, number>()).entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
      /** Filtres propres à la catégorie : seulement ceux pour lesquels au moins un produit a une valeur. */
      attributes: defs.map((d) => ({
        key: d.key, label: d.label, type: d.type,
        values: [...scope.reduce((m, p) => { const v = p.attributes[d.key]; if (v !== undefined) m.set(String(v), (m.get(String(v)) ?? 0) + 1); return m; }, new Map<string, number>()).entries()]
          .map(([value, count]) => ({ value, label: d.type === "boolean" ? (value === "true" ? "Oui" : "Non") : value, count }))
          .sort((a, b) => (d.options ? d.options.indexOf(a.value) - d.options.indexOf(b.value) : a.label.localeCompare(b.label, "fr"))),
      })).filter((f) => f.values.length > 0),
    };
    if (q.minPrice !== undefined && Number.isFinite(q.minPrice)) items = items.filter((p) => p.priceMinor >= q.minPrice!);
    if (q.maxPrice !== undefined && Number.isFinite(q.maxPrice)) items = items.filter((p) => p.priceMinor <= q.maxPrice!);
    if (q.store) items = items.filter((p) => this.stores.get(p.storeId)?.slug === q.store);
    if (q.brand) items = items.filter((p) => p.brand === q.brand);
    // Un filtre d'attribut n'est appliqué que s'il appartient à la catégorie demandée (jamais de filtre « fantôme »).
    for (const [key, value] of Object.entries(q.attrs ?? {})) if (defs.some((d) => d.key === key)) items = items.filter((p) => String(p.attributes[key]) === value);
    if (q.inStock) items = items.filter((p) => this.o.inventory.available(p.id) > 0);
    if (q.sort === "price_asc") items = [...items].sort((a, b) => a.priceMinor - b.priceMinor);
    else if (q.sort === "price_desc") items = [...items].sort((a, b) => b.priceMinor - a.priceMinor);
    else if (q.sort === "new") items = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
    else if (terms.length) items = [...items].sort((a, b) => score(b) - score(a));
    const limit = Math.min(Math.max(q.limit ?? 24, 1), 100);
    const offset = Math.max(q.offset ?? 0, 0);
    return { total: items.length, items: items.slice(offset, offset + limit).map((p) => this.view(p)), facets };
  }

  /** Suggestions de recherche : uniquement des produits et catégories qui existent (jamais de suggestion inventée). */
  suggest(raw: string): { products: Array<{ slug: string; title: string; category: string }>; categories: Array<{ slug: string; name: string }> } {
    const term = norm(raw).slice(0, 60);
    if (term.length < 2) return { products: [], categories: [] };
    const visible = [...this.products.values()].filter((p) => this.visible(p));
    return {
      products: visible.filter((p) => norm(`${p.title} ${p.brand}`).includes(term)).slice(0, 5).map((p) => ({ slug: p.slug, title: p.title, category: this.catName(p) })),
      categories: this.categories().filter((c) => norm(c.name).includes(term)).slice(0, 3).map(({ slug, name }) => ({ slug, name })),
    };
  }

  // ───────────── taxonomie ─────────────
  /** Trouve une catégorie par identifiant, nom ou alias (sans tenir compte des accents ni de la casse). */
  resolveCategory(input: string): CategoryDef | undefined {
    const n = norm(input);
    if (!n) return undefined;
    const all = [...this.taxonomy.values()];
    return all.find((c) => c.id === n) ?? all.find((c) => norm(c.name) === n) ?? all.find((c) => c.aliases?.some((a) => norm(a) === n));
  }
  private catName(p: Product): string { return this.taxonomy.get(p.categoryId)?.name ?? p.categoryId; }
  /** Chemin racine → feuille. */
  private pathOf(id: string): Array<{ slug: string; name: string }> {
    const out: Array<{ slug: string; name: string }> = [];
    for (let c = this.taxonomy.get(id), guard = 0; c && guard < 8; c = c.parentId ? this.taxonomy.get(c.parentId) : undefined, guard++) out.unshift({ slug: c.id, name: c.name });
    return out;
  }
  /** `id` est dans `ancestorId` (ou égal). */
  private inCategory(id: string, ancestorId: string): boolean { return this.pathOf(id).some((c) => c.slug === ancestorId); }
  /** Attributs applicables : ceux des ancêtres puis ceux de la catégorie (la définition la plus proche l'emporte). */
  attributeDefs(id: string): AttributeDef[] {
    const m = new Map<string, AttributeDef>();
    for (const c of this.pathOf(id)) for (const d of this.taxonomy.get(c.slug)?.attributes ?? []) m.set(d.key, d);
    return [...m.values()];
  }
  private capabilitiesOf(id: string): Capability[] {
    return [...new Set(this.pathOf(id).flatMap((c) => this.taxonomy.get(c.slug)?.capabilities ?? []))];
  }
  private attributeList(p: Product) {
    return this.attributeDefs(p.categoryId).filter((d) => p.attributes[d.key] !== undefined).map((d) => ({ key: d.key, label: d.label, value: formatAttribute(d, p.attributes[d.key]!) }));
  }
  /**
   * Expériences réellement disponibles pour ce produit. Une catégorie « éligible » ne suffit pas : l'expérience n'est
   * proposée que si les données qu'elle exige existent. Seul le placement dans une pièce est implémenté : il exige des dimensions.
   */
  private experiencesOf(p: Product): Array<{ id: Capability; available: boolean; missing: string[] }> {
    return this.capabilitiesOf(p.categoryId).filter((c) => c === "spatial_placement").map((id) => ({ id, available: p.dimensionsMm !== null, missing: p.dimensionsMm ? [] : ["dimensions"] }));
  }
  /** Attributs recommandés non renseignés (aide à la complétude, jamais bloquant). */
  missingRecommended(p: Product): string[] {
    return this.attributeDefs(p.categoryId).filter((d) => d.recommended && p.attributes[d.key] === undefined).map((d) => d.label);
  }

  /** Catégories publiques actives ayant au moins un produit visible (comptes cumulés avec les sous-catégories). */
  categories(): Array<{ slug: string; name: string; count: number; parentId: string | null; icon: string; order: number }> {
    const counts = new Map<string, number>();
    for (const p of this.products.values()) {
      if (!this.visible(p)) continue;
      for (const c of this.pathOf(p.categoryId)) counts.set(c.slug, (counts.get(c.slug) ?? 0) + 1);
    }
    return [...this.taxonomy.values()].filter((c) => c.active && (counts.get(c.id) ?? 0) > 0)
      .sort((a, b) => a.order - b.order)
      .map((c) => ({ slug: c.id, name: c.name, count: counts.get(c.id)!, parentId: c.parentId && this.taxonomy.get(c.parentId)?.active ? c.parentId : null, icon: c.icon, order: c.order }));
  }

  /** Page de catégorie : chemin, sous-catégories non vides, filtres applicables et capacités éligibles. */
  categoryDetail(slug: string): Result<{ slug: string; name: string; path: Array<{ slug: string; name: string }>; children: Array<{ slug: string; name: string; count: number }>; count: number; capabilities: Capability[]; attributes: AttributeDef[] }> {
    const c = this.resolveCategory(slug);
    const live = c && c.active ? this.categories().find((x) => x.slug === c.id) : undefined;
    if (!c || !live) return fail("NOT_FOUND", "Catégorie introuvable");
    return ok({ slug: c.id, name: c.name, path: this.pathOf(c.id), count: live.count, capabilities: this.capabilitiesOf(c.id), attributes: this.attributeDefs(c.id),
      children: this.categories().filter((x) => x.parentId === c.id).map(({ slug, name, count }) => ({ slug, name, count })) });
  }

  /** Taxonomie complète des catégories ACTIVES (formulaires vendeur) : attributs hérités inclus. Donnée publique, sans compte. */
  taxonomyTree() {
    return [...this.taxonomy.values()].filter((c) => c.active).sort((a, b) => a.order - b.order)
      .map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, path: this.pathOf(c.id).map((x) => x.name), attributes: this.attributeDefs(c.id), capabilities: this.capabilitiesOf(c.id) }));
  }

  /** Boutique publique (validée seulement) avec ses produits visibles. */
  publicStore(slug: string): Result<{ slug: string; name: string; city: string; productCount: number; products: Array<ReturnType<Marketplace["view"]>> }> {
    const s = [...this.stores.values()].find((x) => x.slug === slug && x.status === "APPROVED");
    if (!s) return fail("NOT_FOUND", "Boutique introuvable");
    const products = [...this.products.values()].filter((p) => p.storeId === s.id && this.visible(p)).map((p) => this.view(p));
    return ok({ slug: s.slug, name: s.name, city: s.city, productCount: products.length, products });
  }

  /** Flux pour le sitemap : uniquement des URL publiques et accessibles. */
  catalogFeed() {
    const products = [...this.products.values()].filter((p) => this.visible(p)).map((p) => ({ slug: p.slug, updatedAt: p.updatedAt }));
    const stores = [...this.stores.values()].filter((s) => s.status === "APPROVED" && [...this.products.values()].some((p) => p.storeId === s.id && this.visible(p))).map((s) => ({ slug: s.slug }));
    return { products, categories: this.categories().map((c) => ({ slug: c.slug, count: c.count })), stores };
  }

  getProduct(idOrSlug: string): Result<ReturnType<Marketplace["view"]>> {
    const p = this.products.get(idOrSlug) ?? [...this.products.values()].find((x) => x.slug === idOrSlug);
    return p && this.visible(p) ? ok(this.view(p)) : fail("NOT_FOUND", "Produit introuvable");
  }

  /** Recalcule le panier côté serveur : prix et disponibilité viennent de la base, jamais du client. */
  quote(items: Array<{ productId: string; quantity: number }>): Result<{ lines: Array<ReturnType<Marketplace["view"]> & { quantity: number; lineMinor: number; problem: string | null }>; subtotalMinor: number; deliveryMinor: number; totalMinor: number; currency: string; valid: boolean }> {
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) return fail("INVALID_INPUT", "Panier vide ou trop grand");
    const merged = new Map<string, number>();
    for (const it of items) {
      if (typeof it?.productId !== "string" || !Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 20) return fail("INVALID_INPUT", "Ligne de panier invalide");
      merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.quantity);
    }
    const lines = [];
    let subtotal = 0;
    const stores = new Set<string>();
    let valid = true;
    for (const [productId, quantity] of merged) {
      const p = this.products.get(productId);
      if (!p || !this.visible(p)) return fail("NOT_FOUND", `Produit indisponible : ${productId}`);
      const available = this.o.inventory.available(p.id);
      const problem = quantity > available ? (available === 0 ? "Rupture de stock" : `Seulement ${available} disponible(s)`) : null;
      if (problem) valid = false;
      stores.add(p.storeId);
      subtotal += p.priceMinor * quantity;
      lines.push({ ...this.view(p), quantity, lineMinor: p.priceMinor * quantity, problem });
    }
    const deliveryMinor = stores.size * this.o.deliveryFeeMinor;
    return ok({ lines, subtotalMinor: subtotal, deliveryMinor, totalMinor: subtotal + deliveryMinor, currency: this.o.currency, valid });
  }

  // ───────────── commande ─────────────
  checkout(buyer: User, input: { items: Array<{ productId: string; quantity: number }>; address: Address; idempotencyKey: string }): Result<{ order: OrderView; created: boolean }> {
    const prep = this.beginCheckout(buyer, input);
    if (!prep.ok) return prep;
    if ("existing" in prep.value) return ok({ order: this.orderView(prep.value.existing), created: false });
    try {
      this.o.payments.initiate(prep.value.payment);
    } catch (e) {
      this.abortCheckout(prep.value);
      throw e;
    }
    this.finishCheckout(prep.value);
    return ok({ order: this.orderView(prep.value.order), created: true });
  }

  /**
   * Checkout durable : initie le paiement via le port (PostgreSQL) et enregistre la commande dans
   * la même foulée. `payments` (mémoire) ne sert plus que de cache de lecture, hydraté après écriture.
   */
  async checkoutWithPort(buyer: User, input: { items: Array<{ productId: string; quantity: number }>; address: Address; idempotencyKey: string }): Promise<Result<{ order: OrderView; created: boolean }>> {
    const finance = this.o.finance;
    if (!finance) throw new Error("checkoutWithPort requiert l'option finance (PaymentPort)");
    const prep = this.beginCheckout(buyer, input);
    if (!prep.ok) return prep;
    if ("existing" in prep.value) return ok({ order: this.orderView(prep.value.existing), created: false });
    const draft = prep.value;
    try {
      await finance.initiate(draft.payment);
    } catch (e) {
      this.abortCheckout(draft);
      throw e;
    }
    if (this.o.orders) {
      try {
        const g = this.toPersisted(draft.order, draft.sellerOrders);
        await this.o.orders.saveOrderGraph(g.order, g.sellerOrders);
      } catch (e) {
        this.abortCheckout(draft);
        throw e;
      }
    }
    this.finishCheckout(draft);
    await this.refreshPayment(draft.payment.paymentId);
    return ok({ order: this.orderView(draft.order), created: true });
  }

  /** Valide, réserve le stock et construit la commande ; l'initiation du paiement reste à la charge de l'appelant. */
  private beginCheckout(buyer: User, input: { items: Array<{ productId: string; quantity: number }>; address: Address; idempotencyKey: string }): Result<{ existing: Order } | CheckoutDraft> {
    if (buyer.role !== "BUYER") return fail("FORBIDDEN", "Réservé aux acheteurs");
    const key = (input.idempotencyKey ?? "").trim();
    if (key.length < 8 || key.length > 100) return fail("INVALID_INPUT", "Clé d'idempotence obligatoire (8 à 100 caractères)");
    const a = input.address;
    if (!a || ![a.fullName, a.phone, a.city, a.line].every((x) => typeof x === "string" && x.trim().length > 0 && x.length <= 200))
      return fail("INVALID_INPUT", "Adresse de livraison incomplète");
    const idemKey = `${buyer.id}:${key}`;
    const prior = this.idem.get(idemKey);
    if (prior) return ok({ existing: this.orders.get(prior)! });

    const q = this.quote(input.items);
    if (!q.ok) return q;
    if (!q.value.valid) return fail("OUT_OF_STOCK", q.value.lines.find((l) => l.problem)!.title + " : " + q.value.lines.find((l) => l.problem)!.problem);

    const orderId = this.id("ord");
    const held: Array<{ id: string; productId: string }> = [];
    const byStore = new Map<string, typeof q.value.lines>();
    for (const l of q.value.lines) byStore.set(l.store.id, [...(byStore.get(l.store.id) ?? []), l]);
    try {
      for (const l of q.value.lines) {
        const rid = `res:${orderId}:${l.id}`;
        this.o.inventory.reserve(rid, l.id, l.quantity);
        held.push({ id: rid, productId: l.id });
        this.persistStock(l.id);
      }
    } catch {
      for (const h of held) { this.o.inventory.release(h.id); this.persistStock(h.productId); }
      return fail("OUT_OF_STOCK", "Stock insuffisant, réessayez");
    }
    const now = this.o.now();
    const paymentId = `pay_${orderId}`;
    const order: Order = { id: orderId, buyerId: buyer.id, address: { ...a }, totalMinor: q.value.totalMinor, currency: this.o.currency, paymentId, createdAt: now, sellerOrderIds: [] };
    const sellerOrders: SellerOrder[] = [];
    for (const [storeId, lines] of byStore) {
      const so: SellerOrder = {
        id: this.id("so"), orderId, storeId,
        state: "CREATED",
        lines: lines.map((l) => ({ productId: l.id, title: l.title, quantity: l.quantity, unitMinor: l.priceMinor })),
        subtotalMinor: lines.reduce((s, l) => s + l.lineMinor, 0), deliveryMinor: this.o.deliveryFeeMinor,
        reservationIds: lines.map((l) => `res:${orderId}:${l.id}`), settled: false,
        history: [{ state: "CREATED", at: now, actor: "SYSTEM" }],
      };
      sellerOrders.push(so);
      order.sellerOrderIds.push(so.id);
    }
    return ok({
      order, sellerOrders, idemKey,
      payment: { paymentId, orderId, amount: q.value.totalMinor, currency: this.o.currency, providerReference: `${this.o.providerPrefix}_${orderId}`, now, ttlMinutes: this.o.paymentTtlMinutes },
    });
  }

  private finishCheckout(draft: CheckoutDraft): void {
    for (const so of draft.sellerOrders) this.sellerOrders.set(so.id, so);
    this.orders.set(draft.order.id, draft.order);
    this.idem.set(draft.idemKey, draft.order.id);
    this.o.onCatalogChange?.(["catalog"]); // le stock disponible a changé
  }

  /** Annule une préparation dont l'initiation/la persistance a échoué : libère le stock réservé. */
  private abortCheckout(draft: CheckoutDraft): void {
    for (const rid of new Set(draft.sellerOrders.flatMap((so) => so.reservationIds))) this.o.inventory.release(rid);
    for (const so of draft.sellerOrders) for (const l of so.lines) this.persistStock(l.productId);
  }

  /** Instantané persistable d'une commande (pour la persistance et l'hydratation). */
  snapshotOrder(orderId: string): { order: PersistedOrder; sellerOrders: PersistedSellerOrder[] } | null {
    const order = this.orders.get(orderId);
    if (!order) return null;
    return this.toPersisted(order, order.sellerOrderIds.map((id) => this.sellerOrders.get(id)!));
  }

  private toPersisted(order: Order, sellerOrders: readonly SellerOrder[]): { order: PersistedOrder; sellerOrders: PersistedSellerOrder[] } {
    return {
      order: { id: order.id, buyerId: order.buyerId, address: { ...order.address }, totalMinor: order.totalMinor, currency: order.currency, paymentId: order.paymentId, sellerOrderIds: [...order.sellerOrderIds], createdAt: order.createdAt },
      sellerOrders: sellerOrders.map((so) => ({
        id: so.id, orderId: so.orderId, storeId: so.storeId, state: so.state, lines: so.lines.map((l) => ({ ...l })),
        subtotalMinor: so.subtotalMinor, deliveryMinor: so.deliveryMinor, reservationIds: [...so.reservationIds], settled: so.settled,
        history: so.history.map((h) => ({ ...h })),
      })),
    };
  }

  /** Met à jour le cache mémoire d'un paiement depuis la source durable. */
  async refreshPayment(paymentId: string): Promise<Payment | undefined> {
    if (!this.o.finance) return this.o.payments.get(paymentId);
    const payment = await this.o.finance.get(paymentId);
    if (payment) this.o.payments.restore(payment);
    return payment;
  }

  /**
   * Rejoue les transactions du ledger durable dans le ledger mémoire (cache de lecture).
   * Idempotent par clé ; les contre-passations (non représentables par `post`) sont ignorées ici
   * et restent lisibles via le port durable. Suffisant pour les vues synchrones de la verticale.
   */
  private async ensureLedgerHydrated(): Promise<void> {
    if (!this.o.finance) return;
    for (const t of await this.o.finance.ledger.list()) {
      if (t.reversesTransactionId) continue;
      this.o.payments.ledger.post({
        idempotencyKey: t.idempotencyKey,
        currency: t.currency,
        description: t.description,
        postings: t.postings,
        ...(t.reference !== undefined ? { reference: t.reference } : {}),
      });
    }
  }

  private persistUser(u: UserRec): void {
    const db = this.o.store; if (!db) return;
    this.background(db.saveUser({ id: u.id, email: u.email, name: u.name, role: u.role, ...(u.staffRole ? { staffRole: u.staffRole } : {}), disabled: u.disabled, salt: u.salt, hash: u.hash }));
  }
  private persistStore(s: Store): void {
    const db = this.o.store; if (!db) return;
    this.background(db.saveStore({ id: s.id, slug: s.slug, ownerId: s.ownerId, name: s.name, city: s.city, status: s.status, phone: s.phone, description: s.description, address: s.address, pickupNote: s.pickupNote, createdAt: s.createdAt, reviewNote: s.reviewNote }));
  }
  private persistProduct(p: Product): void {
    const db = this.o.store; if (!db) return;
    this.background(db.saveProduct({ id: p.id, slug: p.slug, storeId: p.storeId, title: p.title, description: p.description, categoryId: p.categoryId, updatedAt: p.updatedAt, brand: p.brand, attributes: p.attributes, priceMinor: p.priceMinor, currency: p.currency, published: p.published, moderation: p.moderation, moderationNote: p.moderationNote, dimensionsMm: p.dimensionsMm, sku: p.sku, lowStockAt: p.lowStockAt, images: p.images }));
  }
  private persistStock(productId: string): void {
    const db = this.o.store; if (!db) return;
    const onHand = this.o.inventory.onHand(productId);
    const available = this.o.inventory.available(productId);
    this.background(db.saveStock(productId, onHand, Math.max(0, onHand - available)));
  }
  private persistStockMove(m: StockMove): void { const db = this.o.store; if (!db) return; this.background(db.saveStockMove(m)); }
  private persistStoreEvent(e: StoreEvent): void { const db = this.o.store; if (!db) return; this.background(db.saveStoreEvent(e)); }
  private persistModerationEvent(e: ModerationEvent): void { const db = this.o.store; if (!db) return; this.background(db.saveModerationEvent(e)); }
  private persistCategory(c: CategoryDef): void { const db = this.o.store; if (!db) return; this.background(db.saveCategory({ ...c, aliases: c.aliases ?? [] })); }

  private reservationStatus(state: SellerOrderState): ReservationStatus {
    if (state === "CREATED") return "HELD";
    if (state === "EXPIRED" || state === "REJECTED" || state === "CANCELLED" || state === "REFUND_PENDING" || state === "REFUNDED") return "RELEASED";
    if (state === "PAID" || state === "ACCEPTED" || state === "PREPARING" || state === "READY_FOR_PICKUP" || state === "PICKUP_ASSIGNED") return "CONFIRMED";
    return "COMMITTED";
  }

  /**
   * Hydrate le cache de lecture depuis la source durable : paiements, ledger, commandes et noyau boutique.
   * À appeler une fois au démarrage quand les ports durables sont configurés. Idempotent.
   */
  async hydrate(): Promise<void> {
    if (this.o.store) {
      const d = await this.o.store.loadAll();
      for (const u of d.users) {
        const rec: UserRec = { id: u.id, email: u.email, name: u.name, role: u.role as Role, ...(u.staff_role ? { staffRole: u.staff_role as StaffRole } : {}), disabled: u.disabled, salt: u.salt, hash: u.hash };
        this.users.set(rec.id, rec);
        this.byEmail.set(rec.email, rec.id);
      }
      for (const s of d.sessions) this.sessions.set(s.token_hash, { userId: s.user_id, expiresAt: Number(s.expires_at_ms) });
      const parseAttrs = (v: unknown): unknown => { try { return typeof v === "string" ? JSON.parse(v) : v ?? []; } catch { return []; } };
      const categories = new Map<string, CategoryDef>();
      for (const c of d.categories) categories.set(c.id, {
        id: c.id, name: c.name, parentId: c.parent_id, order: c.sort_order, active: c.active, icon: c.icon,
        attributes: parseAttrs(c.attributes) as AttributeDef[], capabilities: c.capabilities as Capability[], aliases: c.aliases,
      });
      for (const c of DEFAULT_TAXONOMY) if (!categories.has(c.id)) categories.set(c.id, { ...c });
      const persisted = new Set(d.categories.map((c) => c.id));
      this.taxonomy.clear();
      for (const c of categories.values()) this.taxonomy.set(c.id, c);
      for (const c of categories.values()) {
        if (persisted.has(c.id)) continue;
        await this.o.store!.saveCategory({ ...c, aliases: c.aliases ?? [] });
      }
      for (const s of d.stores) this.stores.set(s.id, { id: s.id, slug: s.slug, ownerId: s.owner_id, name: s.name, city: s.city, status: s.status as StoreStatus, phone: s.phone, description: s.description, address: s.address, pickupNote: s.pickup_note, createdAt: Number(s.created_at_ms), reviewNote: s.review_note });
      for (const e of d.storeEvents) this.storeEvents.push({ id: e.id, storeId: e.store_id, at: Number(e.at_ms), actor: e.actor, actorName: e.actor_name, kind: e.kind as StoreEvent["kind"], from: e.from_status as StoreStatus, to: e.to_status as StoreStatus, reason: e.reason });
      for (const p of d.products) {
        const prod: Product = { id: p.id, slug: p.slug, storeId: p.store_id, title: p.title, description: p.description, categoryId: p.category_id, updatedAt: Number(p.updated_at_ms), brand: p.brand, attributes: (p.attributes ?? {}) as Product["attributes"], priceMinor: Number(p.price_minor), currency: p.currency, published: p.published, moderation: p.moderation as Moderation, moderationNote: p.moderation_note, dimensionsMm: (p.dimensions_mm ?? null) as Product["dimensionsMm"], sku: p.sku, lowStockAt: p.low_stock_at, images: [] as ProductImage[] };
        this.products.set(prod.id, prod);
      }
      for (const st of d.stock) this.o.inventory.restoreLine(st.product_id, st.on_hand, st.reserved);
      for (const m of d.moves) this.stockMoves.push({ id: m.id, productId: m.product_id, storeId: m.store_id, at: Number(m.at_ms), kind: m.kind as StockMove["kind"], delta: m.delta, onHandAfter: m.on_hand_after, reason: m.reason });
      for (const e of d.modEvents) this.modEvents.push({ id: e.id, productId: e.product_id, at: Number(e.at_ms), actor: e.actor, actorName: e.actor_name, decision: e.decision as ModerationEvent["decision"], note: e.note, from: e.from_state as Moderation });
      const imgs = ((d as unknown as { productImages?: Array<{ product_id: string; url: string; alt: string; position: number }> }).productImages ?? []);
      const byImg = new Map<string, ProductImage[]>();
      for (const img of imgs) { const arr = byImg.get(img.product_id) ?? []; arr.push({ url: img.url, alt: img.alt ?? "" }); byImg.set(img.product_id, arr); }
      for (const [pid, arr] of byImg) { const prod = this.products.get(pid); if (prod) prod.images = arr; }
    }
    if (this.o.finance) {
      for (const p of await this.o.finance.list()) this.o.payments.restore(p);
      await this.ensureLedgerHydrated();
    }
    if (this.o.orders) {
      const graph = await this.o.orders.loadAll();
      for (const o of graph.orders) {
        this.orders.set(o.id, {
          id: o.id, buyerId: o.buyerId, address: { ...o.address }, totalMinor: o.totalMinor,
          currency: o.currency, paymentId: o.paymentId, createdAt: o.createdAt, sellerOrderIds: [...o.sellerOrderIds],
        });
      }
      for (const so of graph.sellerOrders) {
        this.sellerOrders.set(so.id, {
          id: so.id, orderId: so.orderId, storeId: so.storeId, state: so.state as SellerOrderState,
          lines: so.lines.map((l) => ({ ...l })), subtotalMinor: so.subtotalMinor, deliveryMinor: so.deliveryMinor,
          reservationIds: [...so.reservationIds], settled: so.settled,
          history: so.history.map((h) => ({ state: h.state as SellerOrderState, at: h.at, actor: h.actor, ...(h.note !== undefined ? { note: h.note } : {}) })),
        });
      }
    }
    for (const so of this.sellerOrders.values()) {
      const status = this.reservationStatus(so.state);
      so.reservationIds.forEach((id, i) => {
        const line = so.lines[i];
        if (line) this.o.inventory.restoreReservation({ id, variantId: line.productId, quantity: line.quantity, status });
      });
    }
  }

  private async persistOrder(orderId: string): Promise<void> {
    if (!this.o.orders) return;
    const g = this.snapshotOrder(orderId);
    if (g) await this.o.orders.saveOrderGraph(g.order, g.sellerOrders);
  }

  /**
   * Point d'entrée des webhooks : passe par le port durable s'il est configuré, applique les effets aux
   * commandes, puis rafraîchit le cache de paiement et persiste les commandes touchées.
   */
  async handlePaymentWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    const outcome = this.o.finance
      ? await (this.o.finance.handleNotification?.(rawBody, signature) ?? this.o.finance.handleWebhook(rawBody, signature))
      : await this.o.payments.handleNotification(rawBody, signature);
    if (outcome.status !== "APPLIED") return outcome;
    await this.ensureLedgerHydrated();
    await this.syncEffects(outcome.effects);
    return outcome;
  }

  /** Applique des effets puis, en mode durable, rafraîchit le cache de paiement et persiste les commandes. */
  async syncEffects(effects: readonly Effect[]): Promise<void> {
    this.applyEffects(effects);
    if (!this.o.finance) return;
    for (const paymentId of new Set(effects.map((e) => e.paymentId))) await this.refreshPayment(paymentId);
    for (const orderId of new Set(effects.map((e) => e.orderId))) await this.persistOrder(orderId);
  }

  private paymentStatus(o: Order) { return this.o.payments.get(o.paymentId)?.status ?? "UNKNOWN"; }

  orderView(o: Order) {
    return {
      id: o.id, createdAt: o.createdAt, totalMinor: o.totalMinor, currency: o.currency, address: o.address,
      paymentStatus: String(this.paymentStatus(o)),
      paymentReference: this.paymentOf(o)?.providerReference ?? `${this.o.providerPrefix}_${o.id}`,
      parcels: o.sellerOrderIds.map((id) => {
        const so = this.sellerOrders.get(id)!;
        return { id: so.id, store: this.stores.get(so.storeId)?.name ?? so.storeId, state: so.state, lines: so.lines, subtotalMinor: so.subtotalMinor, deliveryMinor: so.deliveryMinor, history: so.history.map((h) => ({ state: h.state, at: h.at })) };
      }),
    };
  }

  getOrderFor(user: User, orderId: string): Result<OrderView> {
    const o = this.orders.get(orderId);
    // 404 (pas 403) : on ne révèle pas l'existence des commandes d'autrui.
    if (!o || o.buyerId !== user.id) return fail("NOT_FOUND", "Commande introuvable");
    return ok(this.orderView(o));
  }

  listOrdersFor(user: User): OrderView[] {
    return [...this.orders.values()].filter((o) => o.buyerId === user.id).sort((a, b) => b.createdAt - a.createdAt).map((o) => this.orderView(o));
  }

  /**
   * Faits d'une commande pour le centre de support : RÉFÉRENCES uniquement (aucune donnée métier copiée).
   * Le contrôle d'accès est le même que pour les autres vues : un client ne voit que ses commandes,
   * le personnel doit détenir « orders.view ». Renvoie null si absente ou non accessible (jamais 403).
   */
  orderFacts(principal: { id: string; role: Role }, orderId: string): {
    orderId: string; buyerId: string; buyerName: string; totalMinor: number; currency: string; paymentStatus: string; createdAt: number;
    stores: Array<{ id: string; name: string }>; parcels: Array<{ id: string; storeId: string; state: string }>;
  } | null {
    const o = this.orders.get(orderId);
    if (!o) return null;
    const staffView = principal.role === "ADMIN" && !this.need(principal as User, "orders.view");
    if (!staffView && o.buyerId !== principal.id) return null;
    const parcels = this.parcelsOf(o);
    const buyer = this.users.get(o.buyerId);
    return {
      orderId: o.id, buyerId: o.buyerId, buyerName: buyer?.name ?? "—", totalMinor: o.totalMinor, currency: o.currency,
      paymentStatus: String(this.paymentStatus(o)), createdAt: o.createdAt,
      stores: [...new Map(parcels.map((so) => [so.storeId, this.stores.get(so.storeId)?.name ?? "—"])).entries()].map(([id, name]) => ({ id, name })),
      parcels: parcels.map((so) => ({ id: so.id, storeId: so.storeId, state: so.state })),
    };
  }

  // ───────────── paiement → commandes ─────────────
  /** Applique les effets émis par PaymentService (webhook confirmé, expiration). Idempotent. */
  applyEffects(effects: readonly Effect[]): void {
    for (const e of effects) {
      const order = this.orders.get(e.orderId);
      if (!order) continue;
      for (const id of order.sellerOrderIds) {
        const so = this.sellerOrders.get(id)!;
        if (so.state !== "CREATED") continue;
        if (e.type === "PAYMENT_CONFIRMED") {
          this.move(so, "PAYMENT_CONFIRMED", "SYSTEM", ["PROVIDER_REFERENCE"]);
          for (const r of so.reservationIds) this.o.inventory.confirm(r);
          for (const l of so.lines) this.persistStock(l.productId);
        } else if (e.type === "PAYMENT_FAILED" || e.type === "PAYMENT_EXPIRED") {
          this.move(so, "EXPIRE", "SYSTEM", []);
          for (const r of so.reservationIds) this.o.inventory.release(r);
          for (const l of so.lines) this.persistStock(l.productId);
          this.o.onCatalogChange?.(["catalog"]);
        }
      }
    }
  }

  /** Expire les paiements échus (après interrogation du prestataire) et libère les fonds arrivés à échéance. À appeler périodiquement. */
  async sweep(): Promise<number> {
    let n = 0;
    const source = this.o.finance ?? this.o.payments;
    for (const o of this.orders.values()) {
      if (this.paymentStatus(o) !== "PENDING") continue;
      const out = await source.expireIfDue(o.paymentId, this.o.now());
      if (out.status === "APPLIED") {
        this.applyEffects(out.effects);
        if (this.o.finance) { await this.refreshPayment(o.paymentId); await this.persistOrder(o.id); }
        n++;
      }
    }
    // La libération des fonds matures (payout gate) reste en mémoire tant qu'elle n'est pas branchée sur le
    // port durable : en mode PostgreSQL on l'omet pour ne pas créer d'écritures absentes de la source de vérité.
    if (!this.o.finance) n += this.releaseMaturedFunds();
    return n;
  }

  /**
   * Libère (en attente → disponible) le net dû des colis livrés depuis plus longtemps que la fenêtre de retour,
   * sauf verrou actif (réclamation, rapprochement). Aucune écriture si la fenêtre est encore ouverte : c'est le
   * seul chemin par lequel les fonds d'un vendeur deviennent retirables.
   */
  private releaseMaturedFunds(): number {
    const now = this.o.now();
    const windowMs = this.returnWindowDays() * Marketplace.DAY;
    let released = 0;
    for (const so of this.sellerOrders.values()) {
      if (!so.settled) continue;
      const deliveredAt = this.deliveredAtOf(so);
      if (deliveredAt === null || now < deliveredAt + windowMs) continue;
      const e = this.earnings(so);
      if (e.basis !== "RECORDED" || e.netMinor <= 0) continue;
      const out = releaseFunds(this.o.payments.ledger, this.gate, {
        orderId: so.orderId,
        sellerId: so.storeId,
        amountMinor: e.netMinor,
        currency: this.o.currency,
        releaseKey: `release:${so.id}`,
      });
      if (out.released && out.created) released++;
    }
    return released;
  }

  private deliveredAtOf(so: SellerOrder): number | null {
    return so.history.find((h) => h.state === "DELIVERED")?.at ?? null;
  }

  private returnWindowDays(): number {
    // Défaut = politique Sénégal (retour sous 7 jours) ; toute injection explicite prime.
    const days = this.o.returnWindowDays ?? 7;
    if (!Number.isInteger(days) || days < 0) throw new RangeError("Fenêtre de retour invalide");
    return days;
  }

  private move(so: SellerOrder, event: SellerOrderEvent, actor: "SYSTEM" | "SELLER" | "CARRIER" | "BUYER", proofs: Parameters<typeof transition>[0]["proofs"], note?: string): Result<SellerOrder> {
    const t = transition({ from: so.state, event, actor, ...(proofs ? { proofs } : {}) });
    if (!t.ok) return fail("INVALID_STATE", t.message);
    so.state = t.to;
    so.history.push({ state: t.to, at: this.o.now(), actor, ...(note ? { note } : {}) });
    return ok(so);
  }

  // ───────────── espace vendeur ─────────────
  /** Boutique approuvée du vendeur connecté, sinon erreur explicite. */
  private approvedStore(user: User): Result<Store> {
    if (user.role !== "SELLER") return fail("FORBIDDEN", "Réservé aux vendeurs");
    const s = this.storeOf(user.id);
    if (!s) return fail("NOT_FOUND", "Aucune boutique");
    if (s.status !== "APPROVED") return fail("STORE_NOT_APPROVED", s.status === "PENDING" ? "Boutique en attente de validation" : s.status === "REJECTED" ? "Inscription refusée" : "Boutique suspendue");
    return ok(s);
  }

  private ownView(p: Product) {
    return { ...p, category: this.catName(p), categoryPath: this.pathOf(p.categoryId), missingAttributes: this.missingRecommended(p), onHand: this.o.inventory.onHand(p.id), available: this.o.inventory.available(p.id), visibility: this.visibilityOf(p), images: p.images };
  }

  /** Pourquoi un produit est (ou n'est pas) visible sur la boutique : explication exacte pour le vendeur. */
  private visibilityOf(p: Product): { live: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (!p.published) reasons.push("Le produit est en brouillon (non publié).");
    if (p.moderation === "PENDING") reasons.push("En attente de validation par l'équipe ÑAKUL DARA.");
    if (p.moderation === "REJECTED") reasons.push(`Rejeté par la modération${p.moderationNote ? ` : ${p.moderationNote}` : "."} Modifiez la fiche pour la soumettre à nouveau.`);
    const st = this.stores.get(p.storeId);
    if (st && st.status !== "APPROVED") reasons.push("La boutique n'est pas validée.");
    return { live: reasons.length === 0, reasons };
  }

  sellerProducts(user: User): Result<ReturnType<Marketplace["ownView"]>[]> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    return ok([...this.products.values()].filter((p) => p.storeId === s.value.id).map((p) => this.ownView(p)));
  }

  private parseProduct(i: Partial<Record<string, unknown>>): Result<Omit<ProductFields, "images"> & { images?: ProductImage[] }> {
    const title = typeof i["title"] === "string" ? i["title"].trim() : "";
    const description = typeof i["description"] === "string" ? i["description"].trim() : "";
    const catInput = typeof i["category"] === "string" ? i["category"].trim() : typeof i["categoryId"] === "string" ? i["categoryId"].trim() : "";
    const price = i["priceMinor"];
    if (!title || title.length > 120) return fail("INVALID_INPUT", "Titre obligatoire (120 caractères max)");
    if (description.length > 4000) return fail("INVALID_INPUT", "Description trop longue");
    if (!catInput || catInput.length > 80) return fail("INVALID_INPUT", "Catégorie obligatoire");
    const cat = this.resolveCategory(catInput);
    if (!cat) return fail("INVALID_INPUT", `Catégorie « ${catInput.slice(0, 40)} » inconnue : choisissez-en une dans la liste`);
    // Une catégorie désactivée n'accepte plus de nouveaux produits, mais ceux qui y sont déjà restent modifiables.
    if (!cat.active && cat.id !== i["categoryId"]) return fail("INVALID_INPUT", `La catégorie « ${cat.name} » n'est plus proposée`);
    const brand = typeof i["brand"] === "string" ? i["brand"].trim() : "";
    if (brand.length > 60) return fail("INVALID_INPUT", "Marque trop longue (60 caractères max)");
    const defs = this.attributeDefs(cat.id);
    const attrs = validateAttributes(defs, i["attributes"]);
    if (!attrs.ok) return fail("INVALID_INPUT", attrs.message);
    if (typeof price !== "number" || !Number.isSafeInteger(price) || price <= 0) return fail("INVALID_INPUT", "Prix invalide (entier de FCFA > 0)");
    let dimensionsMm: Product["dimensionsMm"] = null;
    const d = i["dimensionsMm"] as Record<string, unknown> | null | undefined;
    if (d) {
      const { length, width, height } = d as Record<string, unknown>;
      if (![length, width, height].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0 && v < 100_000)) return fail("INVALID_INPUT", "Dimensions invalides (mm entiers > 0)");
      dimensionsMm = { length: length as number, width: width as number, height: height as number };
    }
        const sku = typeof i["sku"] === "string" ? i["sku"].trim() : "";
    if (sku.length > 40) return fail("INVALID_INPUT", "Référence trop longue (40 caractères max)");
    const low = i["lowStockAt"] === undefined || i["lowStockAt"] === null || i["lowStockAt"] === "" ? 3 : i["lowStockAt"];
    if (typeof low !== "number" || !Number.isInteger(low) || low < 0 || low > 100_000) return fail("INVALID_INPUT", "Seuil d'alerte invalide");
    let images: ProductImage[] | undefined;
    if (i["images"] !== undefined) {
      if (!Array.isArray(i["images"]) || i["images"].length > 8) return fail("INVALID_INPUT", "Images invalides (8 maximum)");
      const seen = new Set<string>();
      const out: ProductImage[] = [];
      for (const raw of i["images"]) {
        const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const url = typeof o["url"] === "string" ? o["url"].trim() : "";
        const alt = typeof o["alt"] === "string" ? o["alt"].trim().slice(0, 120) : "";
        let u: URL;
        try { u = new URL(url); } catch { return fail("INVALID_INPUT", "URL d'image invalide"); }
        const parts = u.pathname.split("/").filter(Boolean);
        if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com" || u.username || u.password || u.port || u.search || u.hash || !url.startsWith("https://res.cloudinary.com/")) return fail("INVALID_INPUT", "URL d'image invalide");
        if (parts[1] !== "image" || parts[2] !== "upload" || parts.length < 4) return fail("INVALID_INPUT", "URL d'image invalide");
        if (this.o.cloudinaryCloudName && parts[0] !== this.o.cloudinaryCloudName) return fail("INVALID_INPUT", "Hôte d'image non autorisé");
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url, alt });
      }
      images = out;
    }
    return ok({ title, description, categoryId: cat.id, brand, attributes: attrs.value, priceMinor: price, published: i["published"] !== false, dimensionsMm, sku, lowStockAt: low, ...(images !== undefined ? { images } : {}) });
  }

  createProduct(user: User, input: Record<string, unknown>): Result<ReturnType<Marketplace["ownView"]>> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    return this.createFor(s.value, input);
  }

  private skuTaken(storeId: string, sku: string, exceptId?: string): boolean {
    return !!sku && [...this.products.values()].some((q) => q.storeId === storeId && q.id !== exceptId && q.sku.toLowerCase() === sku.toLowerCase());
  }

  private logStock(p: Product, kind: StockMove["kind"], delta: number, reason: string) {
    const m: StockMove = { id: this.id("stk"), productId: p.id, storeId: p.storeId, at: this.o.now(), kind, delta, onHandAfter: this.o.inventory.onHand(p.id), reason };
    this.stockMoves.push(m);
    this.persistStock(p.id);
    this.persistStockMove(m);
  }

  private createFor(store: Store, input: Record<string, unknown>): Result<ReturnType<Marketplace["ownView"]>> {
    const parsed = this.parseProduct(input);
    if (!parsed.ok) return parsed;
    const stock = input["stock"];
    if (typeof stock !== "number" || !Number.isInteger(stock) || stock < 0 || stock > 100_000) return fail("INVALID_INPUT", "Stock invalide");
    if (this.skuTaken(store.id, parsed.value.sku)) return fail("CONFLICT", `La référence « ${parsed.value.sku} » existe déjà dans votre boutique`);
    const { images = [], ...fields } = parsed.value;
    const p: Product = { id: this.id("prd"), slug: this.uniqueSlug(fields.title, "produit", (x) => [...this.products.values()].some((q) => q.slug === x)), updatedAt: this.o.now(), storeId: store.id, currency: this.o.currency, moderation: "PENDING", moderationNote: null, ...fields, images };
    this.products.set(p.id, p);
    this.o.inventory.setOnHand(p.id, stock);
    this.logStock(p, "INITIAL", stock, "Stock initial à la création");
    this.persistProduct(p);
    this.o.onCatalogChange?.(["catalog"]);
    return ok(this.ownView(p));
  }

  /** Propriété vérifiée côté serveur : un id d'un autre vendeur donne NOT_FOUND. */
  private ownedProduct(user: User, id: string): Result<Product> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const p = this.products.get(id);
    return p && p.storeId === s.value.id ? ok(p) : fail("NOT_FOUND", "Produit introuvable");
  }

  setProductImages(user: User, id: string, images: unknown): Result<ReturnType<Marketplace["ownView"]>> {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    const parsed = this.parseProduct({ ...p.value, category: p.value.categoryId, images });
    if (!parsed.ok) return parsed;
    p.value.images = parsed.value.images ?? [];
    p.value.updatedAt = this.o.now();
    this.persistProduct(p.value);
    this.o.onCatalogChange?.(["catalog"]);
    return ok(this.ownView(p.value));
  }

  addProductImage(user: User, id: string, image: ProductImage): Result<ReturnType<Marketplace["ownView"]>> {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    const next = [...p.value.images.filter((x) => x.url !== image.url), image].slice(0, 8);
    return this.setProductImages(user, id, next);
  }

  removeProductImage(user: User, id: string, url: string): Result<ReturnType<Marketplace["ownView"]>> {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    return this.setProductImages(user, id, p.value.images.filter((x) => x.url !== url));
  }

  updateProduct(user: User, id: string, input: Record<string, unknown>): Result<ReturnType<Marketplace["ownView"]>> {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    // Concurrence optimiste : si le client indique la version qu'il a lue et qu'elle n'est plus la dernière, on refuse d'écraser.
    if (input["expectedUpdatedAt"] !== undefined && input["expectedUpdatedAt"] !== p.value.updatedAt) return fail("CONFLICT", "Cette fiche a été modifiée depuis son ouverture (autre onglet ou validation de la modération). Rechargez-la avant de modifier.");
    const merged: Record<string, unknown> = { ...p.value, ...input };
    // Changer de catégorie ne conserve que les attributs encore applicables (sauf si la saisie en fournit de nouveaux).
    const target = typeof input["category"] === "string" ? this.resolveCategory(input["category"]) : undefined;
    if (target && target.id !== p.value.categoryId && input["attributes"] === undefined) {
      const defs = this.attributeDefs(target.id);
      merged["attributes"] = Object.fromEntries(Object.entries(p.value.attributes).filter(([k]) => defs.some((d) => d.key === k)));
    }
    const parsed = this.parseProduct(merged);
    if (!parsed.ok) return parsed;
    if (this.skuTaken(p.value.storeId, parsed.value.sku, p.value.id)) return fail("CONFLICT", `La référence « ${parsed.value.sku} » existe déjà dans votre boutique`);
    if (input["stock"] !== undefined) {
      const stock = input["stock"];
      if (typeof stock !== "number" || !Number.isInteger(stock) || stock < 0 || stock > 100_000) return fail("INVALID_INPUT", "Stock invalide");
      const before = this.o.inventory.onHand(p.value.id);
      try { this.o.inventory.setOnHand(p.value.id, stock); } catch { return fail("CONFLICT", "Stock inférieur aux quantités déjà réservées"); }
      if (stock !== before) this.logStock(p.value, "ADJUSTMENT", stock - before, typeof input["stockReason"] === "string" && input["stockReason"].trim() ? input["stockReason"].trim().slice(0, 200) : "Modification de la fiche produit");
    }
    const contentChanged = parsed.value.title !== p.value.title || parsed.value.description !== p.value.description || parsed.value.priceMinor !== p.value.priceMinor;
    Object.assign(p.value, parsed.value);
    p.value.updatedAt = this.o.now();
    if (contentChanged && p.value.moderation === "APPROVED") p.value.moderation = "PENDING"; // une modification repasse en revue
    this.persistProduct(p.value);
    this.o.onCatalogChange?.(["catalog"]);
    return ok(this.ownView(p.value));
  }

  sellerOrders_(user: User, f: { state?: string; q?: string; from?: number; to?: number } = {}): Result<ReturnType<Marketplace["sellerOrderView"]>[]> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const q = f.q?.trim().toLowerCase();
    const list = [...this.sellerOrders.values()]
      .filter((so) => so.storeId === s.value.id && so.state !== "CREATED" && so.state !== "EXPIRED")
      .filter((so) => !f.state || so.state === f.state)
      .filter((so) => { const t = this.orders.get(so.orderId)!.createdAt; return (f.from === undefined || t >= f.from) && (f.to === undefined || t < f.to); })
      .filter((so) => !q || so.id.toLowerCase().includes(q) || so.orderId.toLowerCase().includes(q) || so.lines.some((l) => l.title.toLowerCase().includes(q)))
      .sort((a, b) => this.orders.get(b.orderId)!.createdAt - this.orders.get(a.orderId)!.createdAt)
      .map((so) => this.sellerOrderView(so));
    return ok(list);
  }

  sellerOrder(user: User, id: string): Result<ReturnType<Marketplace["sellerOrderView"]> & { claims: Array<{ id: string; reason: string; createdAt: number }> }> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const so = this.sellerOrders.get(id);
    if (!so || so.storeId !== s.value.id || so.state === "CREATED" || so.state === "EXPIRED") return fail("NOT_FOUND", "Commande introuvable");
    const claims = [...this.claims.values()].filter((c) => c.sellerOrderId === so.id).map((c) => ({ id: c.id, reason: c.reason, createdAt: c.createdAt }));
    return ok({ ...this.sellerOrderView(so), claims });
  }

  /** Actions que le VENDEUR peut effectuer maintenant : lues dans la machine d'états du domaine (jamais déduites côté client). */
  private sellerActions(so: SellerOrder): Array<"accept" | "reject" | "prepare" | "ready"> {
    const map = { accept: "SELLER_ACCEPT", reject: "SELLER_REJECT", prepare: "START_PREPARATION", ready: "MARK_READY" } as const;
    return (Object.keys(map) as Array<keyof typeof map>).filter((a) => transition({ from: so.state, event: map[a], actor: "SELLER", proofs: a === "reject" ? ["REASON"] : [] }).ok);
  }

  /** Gains du colis. RECORDED = lus dans le registre comptable (règle de commission du jour du règlement). ESTIMATE = provisoire (taux actuel). */
  private earnings(so: SellerOrder): { basis: "RECORDED" | "ESTIMATE" | "NONE"; commissionMinor: number; netMinor: number; commissionBps?: number } {
    const tx = this.o.payments.ledger.findByKey(`settle:${so.id}`);
    if (tx) {
      const sum = (account: string, owner?: string) => tx.postings.filter((p) => p.account === account && p.side === "CREDIT" && (owner === undefined || p.ownerId === owner)).reduce((t, p) => t + p.amount, 0);
      return { basis: "RECORDED", commissionMinor: sum("PLATFORM_COMMISSION"), netMinor: sum("SELLER_PENDING", so.storeId) };
    }
    if (["CREATED", "EXPIRED", "REJECTED", "REFUND_PENDING", "REFUNDED", "CANCELLED"].includes(so.state)) return { basis: "NONE", commissionMinor: 0, netMinor: 0 };
    const commission = computeCommission(so.subtotalMinor, this.commissionRule, this.o.now()).commissionMinor;
    return { basis: "ESTIMATE", commissionMinor: commission, netMinor: so.subtotalMinor - commission, commissionBps: this.o.commissionBps };
  }

  private sellerOrderView(so: SellerOrder) {
    const o = this.orders.get(so.orderId)!;
    // Données client : uniquement tant que l'exécution est possible (principe de minimisation).
    const hideShip = ["REJECTED", "REFUND_PENDING", "REFUNDED", "CANCELLED", "COMPLETED", "EXPIRED"].includes(so.state);
    return {
      id: so.id, orderId: so.orderId, state: so.state, lines: so.lines, subtotalMinor: so.subtotalMinor, deliveryMinor: so.deliveryMinor, history: so.history, createdAt: o.createdAt,
      paymentStatus: String(this.paymentStatus(o)), earnings: this.earnings(so), actions: this.sellerActions(so),
      ship: hideShip ? null : { fullName: o.address.fullName, phone: o.address.phone, city: o.address.city, line: o.address.line },
    };
  }

  /** Actions vendeur : les transitions autorisées viennent de la machine d'états du domaine, pas d'ici. */
  sellerAction(user: User, sellerOrderId: string, action: "accept" | "reject" | "prepare" | "ready", reason?: string): Result<unknown> {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const so = this.sellerOrders.get(sellerOrderId);
    if (!so || so.storeId !== s.value.id) return fail("NOT_FOUND", "Commande introuvable");
    const map = { accept: "SELLER_ACCEPT", reject: "SELLER_REJECT", prepare: "START_PREPARATION", ready: "MARK_READY" } as const;
    if (!(action in map)) return fail("INVALID_INPUT", "Action inconnue");
    if (action === "reject" && !reason?.trim()) return fail("INVALID_INPUT", "Un refus doit être motivé");
    const proofs = action === "reject" ? (reason?.trim() ? (["REASON"] as const) : []) : [];
    const r = this.move(so, map[action], "SELLER", proofs, reason?.trim());
    if (!r.ok) return r;
    if (action === "reject") {
      for (const id of so.reservationIds) this.o.inventory.release(id);
      for (const l of so.lines) this.persistStock(l.productId);
      this.move(so, "REFUND_STARTED", "SYSTEM", []);
      const order = this.orders.get(so.orderId)!;
      this.o.onAttention?.({ source: "PAYMENT", sourceId: `refund:${so.id}`, kind: "REFUND_DUE", detail: `Commande ${so.orderId} refusée par le vendeur : rembourser ${so.subtotalMinor + so.deliveryMinor} ${order.currency}`, orderId: so.orderId, amountMinor: so.subtotalMinor + so.deliveryMinor });
    }
    this.background(this.persistOrder(so.orderId));
    return ok(this.sellerOrderView(so));
  }

  /** Finances vendeur : lues dans le ledger, jamais recalculées côté client. */
  sellerFinance(user: User) {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const l = this.o.payments.ledger;
    const mine = [...this.sellerOrders.values()].filter((x) => x.storeId === s.value.id);
    let grossSettled = 0, commissionSettled = 0, inProgress = 0;
    for (const so of mine) {
      const e = this.earnings(so);
      if (e.basis === "RECORDED") { grossSettled += so.subtotalMinor; commissionSettled += e.commissionMinor; }
      else if (e.basis === "ESTIMATE") inProgress += e.netMinor;
    }
    return ok({
      currency: this.o.currency,
      pendingMinor: l.balance("SELLER_PENDING", s.value.id),
      availableMinor: l.balance("SELLER_AVAILABLE", s.value.id),
      settledOrders: mine.filter((x) => x.settled).length,
      grossSettledMinor: grossSettled,
      commissionSettledMinor: commissionSettled,
      /** Estimation PROVISOIRE (taux de commission actuel) pour les colis acceptés mais pas encore livrés. Ne fait pas partie du solde. */
      inProgressEstimateMinor: inProgress,
      commissionBps: this.commissionRule.rateBps,
      /** Règle de commission en vigueur (versionnée) : toute estimation en dépend explicitement. */
      commissionRule: { id: this.commissionRule.id, version: this.commissionRule.version },
      /** Le vendeur peut demander un reversement de ses fonds disponibles ; aucun prestataire réel n'est branché. */
      payoutsSupported: true as const,
      /** Montant déjà détenu en attente (fenêtre de retour non écoulée ou verrou actif). */
      pendingHoldReasons: [...new Set([...mine].flatMap((so) => this.gate.reasons(so.orderId)))],
      minPayoutMinor: this.o.minPayoutMinor ?? 0,
      returnWindowDays: this.returnWindowDays(),
    });
  }

  /** Journal : règlements (montants relus dans le registre) et mouvements du compte « disponible » s'il y en a. */
  sellerTransactions(user: User, f: { from?: number; to?: number; kind?: string; limit?: number; offset?: number } = {}) {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    type Row = { id: string; at: number | null; kind: "SETTLEMENT" | "RELEASE" | "WITHDRAWAL"; orderId: string | null; parcelId: string | null; description: string; grossMinor: number | null; commissionMinor: number | null; amountMinor: number; currency: string; status: "PENDING" | "AVAILABLE" | "PAID_OUT"; ledgerTransactionId: string };
    const rows: Row[] = [];
    for (const so of this.sellerOrders.values()) {
      if (so.storeId !== s.value.id || !so.settled) continue;
      const tx = this.o.payments.ledger.findByKey(`settle:${so.id}`);
      if (!tx) continue;
      const e = this.earnings(so);
      const at = so.history.find((h) => h.state === "DELIVERED")?.at ?? null;
      rows.push({ id: `txn_${so.id}`, at, kind: "SETTLEMENT", orderId: so.orderId, parcelId: so.id, description: `Règlement du colis ${so.id} (commission déduite)`, grossMinor: so.subtotalMinor, commissionMinor: e.commissionMinor, amountMinor: e.netMinor, currency: tx.currency, status: "PENDING", ledgerTransactionId: tx.id });
    }
    for (const tx of this.o.payments.ledger.list()) {
      for (const p of tx.postings) {
        if (p.account !== "SELLER_AVAILABLE" || p.ownerId !== s.value.id) continue;
        const credit = p.side === "CREDIT";
        rows.push({ id: `txn_${tx.id}_${p.account}`, at: null, kind: credit ? "RELEASE" : "WITHDRAWAL", orderId: tx.reference ?? null, parcelId: null, description: tx.description, grossMinor: null, commissionMinor: null, amountMinor: credit ? p.amount : -p.amount, currency: tx.currency, status: credit ? "AVAILABLE" : "PAID_OUT", ledgerTransactionId: tx.id });
      }
    }
    const filtered = rows
      .filter((r) => !f.kind || r.kind === f.kind)
      .filter((r) => r.at === null || ((f.from === undefined || r.at >= f.from) && (f.to === undefined || r.at < f.to)))
      .sort((a, b) => (b.at ?? Infinity) - (a.at ?? Infinity));
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 200), offset = Math.max(f.offset ?? 0, 0);
    return ok({ total: filtered.length, items: filtered.slice(offset, offset + limit), currency: this.o.currency });
  }

  // ───────────── centre vendeur : synthèse, stock, catalogue, profil ─────────────
  private static readonly DAY = 86_400_000;
  private static readonly NOT_RETAINED: readonly SellerOrderState[] = ["REJECTED", "REFUND_PENDING", "REFUNDED", "CANCELLED"];

  /**
   * Synthèse du tableau de bord (fuseau Africa/Dakar = UTC, sans changement d'heure). Définitions :
   * - commande = colis payé de la boutique (hors non payés/expirés), datée par la création de la commande ;
   * - ventes brutes = somme des produits des colis « retenus » (ni refusés, ni remboursés, ni annulés) ; hors frais de livraison ;
   * - net réglé = montant attribué au vendeur lu dans le registre, uniquement pour les colis livrés (règlement enregistré) ;
   * - taux = null quand le dénominateur est nul (jamais 0 % par défaut).
   */
  sellerSummary(user: User, q: { from?: number; to?: number } = {}) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    const store = st.value;
    const D = Marketplace.DAY;
    const now = this.o.now();
    const to = q.to ?? now + 1;
    const from = q.from ?? to - 30 * D;
    if (![from, to].every(Number.isFinite) || from >= to || to - from > 366 * D) return fail("INVALID_INPUT", "Période invalide (366 jours maximum)");
    const mine = [...this.sellerOrders.values()].filter((so) => so.storeId === store.id && so.state !== "CREATED" && so.state !== "EXPIRED");
    const createdAt = (so: SellerOrder) => this.orders.get(so.orderId)!.createdAt;
    const inRange = (a: number, b: number) => mine.filter((so) => createdAt(so) >= a && createdAt(so) < b);
    const metrics = (list: SellerOrder[]) => {
      const retained = list.filter((so) => !Marketplace.NOT_RETAINED.includes(so.state));
      const grossMinor = retained.reduce((t, so) => t + so.subtotalMinor, 0);
      const accepted = list.filter((so) => so.history.some((h) => h.state === "ACCEPTED")).length;
      const rejected = list.filter((so) => so.state === "REJECTED" || so.state === "REFUND_PENDING" || so.state === "REFUNDED").length;
      const decided = accepted + rejected;
      const post = list.filter((so) => ["DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURN_TO_SELLER"].includes(so.state));
      const returned = post.filter((so) => so.state === "RETURN_REQUESTED" || so.state === "RETURN_TO_SELLER").length;
      const delays = list.flatMap((so) => {
        const paid = so.history.find((h) => h.state === "PAID")?.at;
        const dec = so.history.find((h) => h.state === "ACCEPTED" || h.state === "REJECTED")?.at;
        return paid !== undefined && dec !== undefined ? [dec - paid] : [];
      }).sort((x, y) => x - y);
      return {
        orders: list.length,
        retainedOrders: retained.length,
        grossMinor,
        avgBasketMinor: retained.length ? Math.floor(grossMinor / retained.length) : null,
        settledNetMinor: list.reduce((t, so) => { const e = this.earnings(so); return e.basis === "RECORDED" ? t + e.netMinor : t; }, 0),
        acceptanceRate: decided ? accepted / decided : null,
        refusalRate: list.length ? rejected / list.length : null,
        cancelledOrders: list.filter((so) => so.state === "CANCELLED").length,
        returnRate: post.length ? returned / post.length : null,
        medianDecisionMs: delays.length ? delays[Math.floor(delays.length / 2)]! : null,
      };
    };
    const cur = inRange(from, to);
    const span = to - from;
    const retained = cur.filter((so) => !Marketplace.NOT_RETAINED.includes(so.state));
    const days: Array<{ day: string; orders: number; grossMinor: number }> = [];
    for (let d = Math.floor(from / D); d <= Math.floor((to - 1) / D); d++) {
      const lo = d * D, hi = lo + D;
      const day = cur.filter((so) => createdAt(so) >= lo && createdAt(so) < hi);
      days.push({ day: new Date(lo).toISOString().slice(0, 10), orders: day.length, grossMinor: day.filter((so) => !Marketplace.NOT_RETAINED.includes(so.state)).reduce((t, so) => t + so.subtotalMinor, 0) });
    }
    const statusBreakdown: Record<string, number> = {};
    for (const so of cur) statusBreakdown[so.state] = (statusBreakdown[so.state] ?? 0) + 1;
    const agg = new Map<string, { productId: string; title: string; quantity: number; revenueMinor: number }>();
    for (const so of retained) for (const l of so.lines) {
      const a = agg.get(l.productId) ?? { productId: l.productId, title: l.title, quantity: 0, revenueMinor: 0 };
      a.quantity += l.quantity; a.revenueMinor += l.quantity * l.unitMinor;
      agg.set(l.productId, a);
    }
    const prods = [...this.products.values()].filter((p) => p.storeId === store.id);
    const active = prods.filter((p) => p.published && p.moderation === "APPROVED");
    const out = active.filter((p) => this.o.inventory.available(p.id) === 0);
    const low = active.filter((p) => { const a = this.o.inventory.available(p.id); return a > 0 && a <= p.lowStockAt; });
    const rejectedProducts = prods.filter((p) => p.moderation === "REJECTED");
    const incomplete = prods.filter((p) => p.moderation !== "REJECTED" && p.description.trim().length < 20);
    const openClaims = [...this.claims.values()].filter((c) => this.sellerOrders.get(c.sellerOrderId)?.storeId === store.id);
    const byState = (...states: SellerOrderState[]) => mine.filter((so) => states.includes(so.state));
    const newOrders = byState("PAID");
    const profile = this.profileSteps(store);
    // Règles de priorité FIXES et documentées (docs/SELLER-CENTER.md) : 1 = un client ou de l'argent attend, 2 = bloque des ventes, 3 = amélioration.
    const todo: Array<{ id: string; priority: 1 | 2 | 3; count: number; title: string; detail: string; href: string }> = [];
    const push = (id: string, priority: 1 | 2 | 3, count: number, title: string, detail: string, href: string) => { if (count > 0) todo.push({ id, priority, count, title, detail, href }); };
    push("new-orders", 1, newOrders.length, "Commandes à accepter ou refuser", newOrders.length ? `La plus ancienne attend depuis le ${new Date(Math.min(...newOrders.map(createdAt))).toISOString().slice(0, 10)}.` : "", "/commandes?etat=PAID");
    push("delivery-problems", 1, byState("DELIVERY_FAILED", "RETURN_TO_SELLER").length, "Livraisons en difficulté", "Livraison échouée ou colis revenu chez vous.", "/commandes?etat=DELIVERY_FAILED");
    push("claims", 1, openClaims.length, "Réclamations clients", "Un client a ouvert une réclamation sur une de vos commandes.", "/reclamations");
    push("to-prepare", 2, byState("ACCEPTED", "PREPARING").length, "Commandes à préparer", "Acceptées ou en préparation : à marquer prêtes pour la collecte.", "/commandes?etat=ACCEPTED");
    push("out-of-stock", 2, out.length, "Produits en rupture", "Publiés mais impossibles à acheter.", "/stock?niveau=out");
    push("rejected-products", 2, rejectedProducts.length, "Produits rejetés à corriger", "La modération a motivé son refus : corrigez la fiche.", "/produits?statut=rejected");
    push("low-stock", 3, low.length, "Stocks faibles", "Disponible sous le seuil d'alerte du produit.", "/stock?niveau=low");
    push("incomplete", 3, incomplete.length, "Fiches à enrichir", "Description de moins de 20 caractères.", "/produits");
    push("profile", 3, profile.filter((x) => !x.done).length, "Profil boutique à compléter", "Étapes restantes avant d'être pleinement opérationnel.", "/profil");
    todo.sort((a, b) => a.priority - b.priority || b.count - a.count);
    return ok({
      currency: this.o.currency,
      period: { from, to, timezone: "Africa/Dakar" },
      current: metrics(cur),
      previous: metrics(inRange(from - span, from)),
      series: days,
      statusBreakdown,
      topProducts: [...agg.values()].sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 10),
      catalog: { active: active.length, total: prods.length, pendingModeration: prods.filter((p) => p.moderation === "PENDING").length, rejected: rejectedProducts.length, drafts: prods.filter((p) => !p.published).length, outOfStock: out.length, lowStock: low.length },
      todo,
    });
  }

  private profileSteps(store: Store): Array<{ id: string; label: string; done: boolean; hint: string }> {
    const prods = [...this.products.values()].filter((p) => p.storeId === store.id);
    return [
      { id: "contact", label: "Téléphone de contact", done: store.phone.length > 0, hint: "Utilisé par l'équipe ÑAKUL DARA pour vous joindre." },
      { id: "description", label: "Présentation de la boutique (20 caractères min.)", done: store.description.trim().length >= 20, hint: "Affichée aux clients et aux moteurs de recherche." },
      { id: "address", label: "Adresse de retrait des colis", done: store.address.trim().length > 0, hint: "Où le transporteur collecte vos colis." },
      { id: "first-product", label: "Premier produit ajouté", done: prods.length > 0, hint: "Créez une fiche, elle sera soumise à modération." },
      { id: "approved-product", label: "Un produit approuvé et publié", done: prods.some((p) => p.published && p.moderation === "APPROVED"), hint: "Décision de la modération ÑAKUL DARA." },
      { id: "store-approved", label: "Boutique validée par ÑAKUL DARA", done: store.status === "APPROVED", hint: "Décision de l'équipe : elle ne dépend pas de cette liste." },
    ];
  }

  /** Profil + progression. Accessible même quand la boutique est en attente (c'est le moment de la compléter). */
  sellerProfile(user: User): Result<{ store: Store; onboarding: { steps: ReturnType<Marketplace["profileSteps"]>; done: number; total: number } }> {
    if (user.role !== "SELLER") return fail("FORBIDDEN", "Réservé aux vendeurs");
    const s = this.storeOf(user.id);
    if (!s) return fail("NOT_FOUND", "Aucune boutique");
    const steps = this.profileSteps(s);
    return ok({ store: s, onboarding: { steps, done: steps.filter((x) => x.done).length, total: steps.length } });
  }

  sellerUpdateStore(user: User, input: Record<string, unknown>): Result<{ store: Store }> {
    if (user.role !== "SELLER") return fail("FORBIDDEN", "Réservé aux vendeurs");
    const s = this.storeOf(user.id);
    if (!s) return fail("NOT_FOUND", "Aucune boutique");
    if (s.status === "SUSPENDED") return fail("STORE_NOT_APPROVED", "Boutique suspendue : contactez le support");
    if (s.status === "REJECTED") return fail("STORE_NOT_APPROVED", "Inscription refusée : contactez le support");
    const str = (k: string, max: number): string | null | undefined => {
      const v = input[k];
      if (v === undefined) return undefined;
      if (typeof v !== "string" || v.trim().length > max) return null;
      return v.trim();
    };
    const phone = str("phone", 30), description = str("description", 1000), address = str("address", 300), pickupNote = str("pickupNote", 300), city = str("city", 80);
    if ([phone, description, address, pickupNote, city].some((v) => v === null)) return fail("INVALID_INPUT", "Champ trop long ou invalide");
    if (phone !== undefined && phone !== null && phone !== "" && !/^(\+|00)?[0-9][0-9\s.\-()]{6,28}$/.test(phone)) return fail("INVALID_INPUT", "Numéro de téléphone invalide");
    if (city === "") return fail("INVALID_INPUT", "La ville ne peut pas être vide");
    if (phone !== undefined) s.phone = phone!;
    if (description !== undefined) s.description = description!;
    if (address !== undefined) s.address = address!;
    if (pickupNote !== undefined) s.pickupNote = pickupNote!;
    if (city !== undefined) s.city = city!;
    this.persistStore(s);
    this.o.onCatalogChange?.(["catalog"]);
    return ok({ store: s });
  }

  sellerProduct(user: User, id: string) {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    const moves = this.stockMoves.filter((m) => m.productId === id).slice(-20).reverse();
    return ok({ ...this.ownView(p.value), moves });
  }

  private soldUnits(storeId: string): Map<string, number> {
    const m = new Map<string, number>();
    for (const so of this.sellerOrders.values()) {
      if (so.storeId !== storeId || ["CREATED", "EXPIRED", ...Marketplace.NOT_RETAINED].includes(so.state)) continue;
      for (const l of so.lines) m.set(l.productId, (m.get(l.productId) ?? 0) + l.quantity);
    }
    return m;
  }

  /** Catalogue du vendeur : recherche, filtres, tri, pagination côté serveur (conçu pour des milliers de références). */
  sellerCatalog(user: User, f: { q?: string; status?: string; stock?: string; sort?: string; limit?: number; offset?: number } = {}) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    const sold = this.soldUnits(st.value.id);
    const all = [...this.products.values()].filter((p) => p.storeId === st.value.id);
    const level = (p: Product) => { const a = this.o.inventory.available(p.id); return a === 0 ? "out" : a <= p.lowStockAt ? "low" : "ok"; };
    const q = f.q?.trim().toLowerCase();
    let list = all
      .filter((p) => !q || p.title.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || this.catName(p).toLowerCase().includes(q) || p.brand.toLowerCase().includes(q))
      .filter((p) => !f.status || (f.status === "draft" ? !p.published : f.status === "published" ? p.published : p.moderation === f.status.toUpperCase()))
      .filter((p) => !f.stock || level(p) === f.stock);
    const cmp: Record<string, (a: Product, b: Product) => number> = {
      updated: (a, b) => b.updatedAt - a.updatedAt, price_asc: (a, b) => a.priceMinor - b.priceMinor, price_desc: (a, b) => b.priceMinor - a.priceMinor,
      title: (a, b) => a.title.localeCompare(b.title, "fr"), stock_asc: (a, b) => this.o.inventory.available(a.id) - this.o.inventory.available(b.id),
      sales_desc: (a, b) => (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0),
    };
    list = [...list].sort(cmp[f.sort ?? "updated"] ?? cmp["updated"]!);
    const limit = Math.min(Math.max(f.limit ?? 25, 1), 100), offset = Math.max(f.offset ?? 0, 0);
    return ok({
      total: list.length,
      items: list.slice(offset, offset + limit).map((p) => ({ ...this.ownView(p), sold: sold.get(p.id) ?? 0 })),
      counts: { all: all.length, published: all.filter((p) => p.published).length, draft: all.filter((p) => !p.published).length, pending: all.filter((p) => p.moderation === "PENDING").length, rejected: all.filter((p) => p.moderation === "REJECTED").length, out: all.filter((p) => level(p) === "out").length, low: all.filter((p) => level(p) === "low").length },
    });
  }

  /** Actions groupées : uniquement sur des produits de la boutique ; un id étranger est traité comme inconnu (aucune fuite). */
  sellerBulk(user: User, ids: unknown, action: unknown) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every((i) => typeof i === "string")) return fail("INVALID_INPUT", "Sélection invalide (1 à 200 produits)");
    if (action !== "publish" && action !== "unpublish") return fail("INVALID_INPUT", "Action inconnue");
    let changed = 0, unchanged = 0, notFound = 0;
    for (const id of new Set(ids as string[])) {
      const p = this.products.get(id);
      if (!p || p.storeId !== st.value.id) { notFound++; continue; }
      const target = action === "publish";
      if (p.published === target) { unchanged++; continue; }
      p.published = target; p.updatedAt = this.o.now(); changed++; this.persistProduct(p);
    }
    if (changed) this.o.onCatalogChange?.(["catalog"]);
    return ok({ changed, unchanged, notFound });
  }

  /**
   * Import en masse. dryRun=true : valide chaque ligne sans rien créer. dryRun=false : crée UNIQUEMENT les lignes valides ;
   * le résultat distingue créées / refusées (un import partiel n'est jamais présenté comme réussi).
   */
  sellerImport(user: User, rows: unknown, dryRun: boolean) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 500) return fail("INVALID_INPUT", "Fournissez entre 1 et 500 lignes");
    const seen = new Set<string>();
    const results = rows.map((raw, i) => {
      const line = i + 1;
      const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const row = { ...r, priceMinor: r["priceMinor"], stock: r["stock"] };
      const parsed = this.parseProduct(row);
      if (!parsed.ok) return { line, ok: false as const, error: parsed.message };
      const stock = row.stock;
      if (typeof stock !== "number" || !Number.isInteger(stock) || stock < 0 || stock > 100_000) return { line, ok: false as const, error: "Stock invalide" };
      const sku = parsed.value.sku.toLowerCase();
      if (sku && seen.has(sku)) return { line, ok: false as const, error: `Référence « ${parsed.value.sku} » en double dans le fichier` };
      if (this.skuTaken(st.value.id, parsed.value.sku)) return { line, ok: false as const, error: `Référence « ${parsed.value.sku} » déjà utilisée dans votre boutique` };
      if (sku) seen.add(sku);
      if (dryRun) return { line, ok: true as const };
      const c = this.createFor(st.value, row);
      return c.ok ? { line, ok: true as const, productId: c.value.id } : { line, ok: false as const, error: c.message };
    });
    const valid = results.filter((x) => x.ok).length;
    return ok({ dryRun, total: results.length, valid, invalid: results.length - valid, created: dryRun ? 0 : valid, results });
  }

  /** Stock par produit : physique (en main), réservé (commandes en cours) et disponible à la vente. */
  sellerStock(user: User, f: { level?: string; q?: string } = {}) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    const q = f.q?.trim().toLowerCase();
    const rows = [...this.products.values()].filter((p) => p.storeId === st.value.id).map((p) => {
      const onHand = this.o.inventory.onHand(p.id), available = this.o.inventory.available(p.id);
      return { id: p.id, title: p.title, sku: p.sku, onHand, reserved: onHand - available, available, lowStockAt: p.lowStockAt, level: (available === 0 ? "out" : available <= p.lowStockAt ? "low" : "ok") as "out" | "low" | "ok", published: p.published, moderation: p.moderation };
    });
    return ok({
      counts: { all: rows.length, out: rows.filter((r) => r.level === "out").length, low: rows.filter((r) => r.level === "low").length },
      items: rows.filter((r) => (!f.level || r.level === f.level) && (!q || r.title.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q))).sort((a, b) => a.available - b.available),
    });
  }

  /** Ajustement justifié : la raison est obligatoire et le mouvement est ajouté au journal (jamais écrasé). */
  adjustStock(user: User, id: string, input: { onHand?: unknown; reason?: unknown }) {
    const p = this.ownedProduct(user, id);
    if (!p.ok) return p;
    const next = input.onHand;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (typeof next !== "number" || !Number.isInteger(next) || next < 0 || next > 100_000) return fail("INVALID_INPUT", "Quantité invalide");
    if (!reason || reason.length > 200) return fail("INVALID_INPUT", "Un ajustement doit être justifié (200 caractères max)");
    const before = this.o.inventory.onHand(id);
    if (next === before) return fail("INVALID_INPUT", "Aucun changement de quantité");
    try { this.o.inventory.setOnHand(id, next); } catch { return fail("CONFLICT", "Impossible de descendre sous la quantité déjà réservée par des commandes en cours"); }
    this.logStock(p.value, "ADJUSTMENT", next - before, reason);
    p.value.updatedAt = this.o.now();
    this.persistProduct(p.value);
    this.o.onCatalogChange?.(["catalog"]);
    return ok({ ...this.ownView(p.value) });
  }

  sellerStockMoves(user: User, f: { productId?: string; limit?: number; offset?: number } = {}) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    const titles = new Map([...this.products.values()].filter((p) => p.storeId === st.value.id).map((p) => [p.id, p.title] as const));
    const all = this.stockMoves.filter((m) => m.storeId === st.value.id && (!f.productId || m.productId === f.productId)).slice().reverse();
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 200), offset = Math.max(f.offset ?? 0, 0);
    return ok({ total: all.length, items: all.slice(offset, offset + limit).map((m) => ({ ...m, title: titles.get(m.productId) ?? m.productId })) });
  }

  /** Réclamations ouvertes par les clients sur les commandes de la boutique. Lecture seule : la décision appartient à la plateforme. */
  sellerClaims(user: User) {
    const st = this.approvedStore(user);
    if (!st.ok) return st;
    return ok([...this.claims.values()].flatMap((c) => {
      const so = this.sellerOrders.get(c.sellerOrderId);
      if (!so || so.storeId !== st.value.id) return [];
      return [{ id: c.id, sellerOrderId: so.id, orderId: so.orderId, reason: c.reason, createdAt: c.createdAt, state: so.state, lines: so.lines, amountMinor: so.subtotalMinor }];
    }).sort((a, b) => b.createdAt - a.createdAt));
  }

  // ───────────── livraison simulée (MODE TEST uniquement, câblé par l'API) ─────────────
  /** Fait avancer un colis d'une étape comme le ferait le transporteur. Réservé au mode test : La Poste n'est pas branchée. */
  async simulateCarrierStep(sellerOrderId: string): Promise<Result<unknown>> {
    const so = this.sellerOrders.get(sellerOrderId);
    if (!so) return fail("NOT_FOUND", "Commande introuvable");
    const steps: Record<string, [SellerOrderEvent, "SYSTEM" | "CARRIER", Parameters<typeof transition>[0]["proofs"]]> = {
      READY_FOR_PICKUP: ["ASSIGN_PICKUP", "SYSTEM", []],
      PICKUP_ASSIGNED: ["PICKUP_DONE", "CARRIER", ["CARRIER_SCAN"]],
      PICKED_UP: ["ENTER_TRANSIT", "SYSTEM", []],
      IN_TRANSIT: ["OUT_FOR_DELIVERY", "SYSTEM", []],
      OUT_FOR_DELIVERY: ["DELIVERY_CONFIRMED", "CARRIER", ["CARRIER_ATTESTATION"]],
    };
    const step = steps[so.state];
    if (!step) return fail("INVALID_STATE", `Rien à simuler depuis ${so.state}`);
    const r = this.move(so, step[0], step[1], step[2]);
    if (!r.ok) return r;
    if (so.state === "PICKED_UP") {
      so.reservationIds.forEach((id, i) => {
        this.o.inventory.commit(id);
        const line = so.lines[i];
        const prod = line && this.products.get(line.productId);
        if (line && prod) this.logStock(prod, "SALE", -line.quantity, `Colis ${so.id} collecté`);
      });
    }
    if (so.state === "DELIVERED") await this.settle(so);
    await this.persistOrder(so.orderId);
    return ok(this.sellerOrderView(so));
  }

  // ───────────── pont « dernier kilomètre » (module @nakul/delivery, via l'API) ─────────────
  /** État logistique d'une sous-commande, ou null si elle n'existe pas. */
  carrierState(sellerOrderId: string): SellerOrderState | null {
    return this.sellerOrders.get(sellerOrderId)?.state ?? null;
  }

  /**
   * Applique un événement transporteur à une sous-commande : c'est le PONT entre les missions de livraison
   * (@nakul/delivery) et la machine d'états des commandes vendeur, qui reste la seule à faire autorité sur l'état.
   * Aucune transition inventée : la table du domaine décide. Les effets de bord (stock, règlement) sont appliqués
   * exactement comme pour la simulation transporteur.
   */
  async carrierApply(sellerOrderId: string, event: SellerOrderEvent, actor: "CARRIER" | "SYSTEM", proofs: readonly Proof[]): Promise<Result<{ id: string; state: SellerOrderState }>> {
    const so = this.sellerOrders.get(sellerOrderId);
    if (!so) return fail("NOT_FOUND", "Colis introuvable");
    const r = this.move(so, event, actor, [...proofs]);
    if (!r.ok) return r;
    if (so.state === "PICKED_UP") {
      so.reservationIds.forEach((id, i) => {
        this.o.inventory.commit(id);
        const line = so.lines[i];
        const prod = line && this.products.get(line.productId);
        if (line && prod) this.logStock(prod, "SALE", -line.quantity, `Colis ${so.id} collecté`);
      });
    }
    if (so.state === "DELIVERED") await this.settle(so);
    await this.persistOrder(so.orderId);
    return ok({ id: so.id, state: so.state });
  }

  /**
   * Répartit les fonds d'un colis livré (attente client → vendeur + commission + livraison).
   * Écrit d'abord dans la source durable (PG) puis réplique dans le ledger mémoire (cache de lecture),
   * afin que les vues (gains, transactions) restent synchrones sans jamais faire du mémoire la vérité.
   */
  private async settle(so: SellerOrder): Promise<void> {
    if (so.settled) return;
    const commission = computeCommission(so.subtotalMinor, this.commissionRule, this.o.now()).commissionMinor;
    const postings = [
      { account: "CUSTOMER_FUNDS_HELD" as const, side: "DEBIT" as const, amount: so.subtotalMinor + so.deliveryMinor, ownerId: so.orderId },
      { account: "SELLER_PENDING" as const, side: "CREDIT" as const, amount: so.subtotalMinor - commission, ownerId: so.storeId },
      { account: "DELIVERY_REVENUE" as const, side: "CREDIT" as const, amount: so.deliveryMinor },
      ...(commission > 0 ? [{ account: "PLATFORM_COMMISSION" as const, side: "CREDIT" as const, amount: commission }] : []),
    ];
    const input = { idempotencyKey: `settle:${so.id}`, currency: this.o.currency, description: `Règlement ${so.id}`, reference: so.orderId, postings };
    if (this.o.finance) {
      await this.ensureLedgerHydrated();
      await this.o.finance.ledger.post(input);
      this.o.payments.ledger.post(input);
    } else {
      this.o.payments.ledger.post(input);
    }
    so.settled = true;
    await this.persistOrder(so.orderId);
  }

  // ───────────── réclamations ─────────────
  openClaim(user: User, sellerOrderId: string, reason: string): Result<Claim> {
    const so = this.sellerOrders.get(sellerOrderId);
    const order = so ? this.orders.get(so.orderId) : undefined;
    if (!so || !order || order.buyerId !== user.id) return fail("NOT_FOUND", "Commande introuvable");
    if (!reason.trim() || reason.length > 2000) return fail("INVALID_INPUT", "Motif obligatoire");
    if (["CREATED", "EXPIRED"].includes(so.state)) return fail("INVALID_STATE", "Commande non payée");
    const existing = [...this.claims.values()].find((c) => c.sellerOrderId === sellerOrderId && c.buyerId === user.id);
    if (existing) return ok(existing);
    const c: Claim = { id: this.id("clm"), sellerOrderId, buyerId: user.id, reason: reason.trim(), createdAt: this.o.now() };
    this.claims.set(c.id, c);
    // Une réclamation ouvre un verrou : les fonds du vendeur ne deviennent pas disponibles tant qu'elle n'est pas traitée.
    this.gate.addHold(so.orderId, `claim:${c.id}`);
    this.o.onAttention?.({ source: "DISPUTE", sourceId: c.id, kind: "CLAIM_OPENED", detail: `Réclamation sur ${sellerOrderId} : ${c.reason.slice(0, 200)}`, orderId: so.orderId, amountMinor: so.subtotalMinor + so.deliveryMinor });
    return ok(c);
  }

  claimsFor(user: User) { return [...this.claims.values()].filter((c) => c.buyerId === user.id); }

  // ───────────── administration (personnel ÑAKUL DARA) ─────────────
  // Chaque méthode vérifie la permission du rôle de personnel CÔTÉ SERVEUR ; chaque écriture est historisée
  // (historique métier consultable) et inscrite au journal d'audit chaîné. Aucune méthode ne force un état arbitraire.

  private static readonly DEFAULT_DELAY_MS: Partial<Record<SellerOrderState, number>> = {
    PAID: 24 * 3_600_000, ACCEPTED: 72 * 3_600_000, PREPARING: 72 * 3_600_000, READY_FOR_PICKUP: 48 * 3_600_000,
    PICKUP_ASSIGNED: 48 * 3_600_000, PICKED_UP: 5 * 86_400_000, IN_TRANSIT: 5 * 86_400_000, OUT_FOR_DELIVERY: 5 * 86_400_000,
  };
  private static readonly CAPTURED = ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"];
  private readonly orderEvents: Array<{ orderId: string; at: number; actor: string; actorName: string; reason: string }> = [];

  /** Refuse (et journalise, pour une écriture) tout accès hors des permissions du rôle de personnel. */
  private need(user: User, perm: Permission, audited?: { action: string; subject: string }): { ok: false; code: ErrorCode; message: string } | null {
    const rec = this.users.get(user.id);
    if (user.role === "ADMIN" && rec && !rec.disabled && can(rec.staffRole, perm)) return null;
    if (audited) this.record(user, "ACCESS_DENIED", audited.subject, { reason: `${audited.action} refusé (permission ${perm})` });
    return fail("FORBIDDEN", "Votre rôle ne vous autorise pas cette opération");
  }

  private record(user: User, action: string, subject: string, data: { reason?: string; before?: unknown; after?: unknown } = {}) {
    this.o.audit?.({ actor: user.id, action, subject, detail: JSON.stringify({ role: user.staffRole ?? null, ...data }).slice(0, 2000) });
  }

  private static page<T>(list: T[], q: { limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(Math.floor(q.limit ?? 25) || 25, 1), 100);
    const offset = Math.max(Math.floor(q.offset ?? 0) || 0, 0);
    return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
  }

  private paymentOf(o: Order) { return this.o.payments.get(o.paymentId); }
  private isCaptured(o: Order) { const p = this.paymentOf(o); return !!p && p.capturedAmount !== null; }
  private parcelsOf(o: Order) { return o.sellerOrderIds.map((id) => this.sellerOrders.get(id)!).filter(Boolean); }
  private lastChange(so: SellerOrder) { return so.history.at(-1)?.at ?? this.orders.get(so.orderId)?.createdAt ?? 0; }
  private delayLimit(state: SellerOrderState): number | undefined { return this.o.delayMs?.[state] ?? Marketplace.DEFAULT_DELAY_MS[state]; }
  private isDelayed(so: SellerOrder, now: number) { const lim = this.delayLimit(so.state); return lim !== undefined && now - this.lastChange(so) > lim; }
  private static readonly INCIDENT: readonly SellerOrderState[] = ["DELIVERY_FAILED", "RETURN_TO_SELLER"];

  /** Problèmes constatés sur une commande : uniquement des faits lus dans les données (aucune estimation). */
  private orderProblems(o: Order, now: number): string[] {
    const out: string[] = [];
    const p = this.paymentOf(o);
    const status = String(p?.status ?? "UNKNOWN");
    if (status === "FAILED") out.push("Paiement échoué");
    if (status === "EXPIRED") out.push("Paiement expiré");
    if (p && this.o.payments.anomalies().some((a) => a.paymentId === p.id)) out.push("Anomalie de paiement à traiter");
    for (const so of this.parcelsOf(o)) {
      if (Marketplace.INCIDENT.includes(so.state)) out.push(`Incident de livraison (${so.id})`);
      else if (so.state === "REFUND_PENDING") out.push(`Remboursement à traiter (${so.id})`);
      else if (this.isDelayed(so, now)) out.push(`Colis en retard à l'état ${so.state} (${so.id})`);
    }
    if ([...this.claims.values()].some((c) => this.parcelsOf(o).some((so) => so.id === c.sellerOrderId))) out.push("Réclamation du client");
    return out;
  }

  private buyerView(user: User, buyerId: string, address?: Address) {
    const b = this.users.get(buyerId);
    const pii = !this.need(user, "orders.customer_data");
    return { id: buyerId, name: pii ? (b?.name ?? "—") : null, email: pii ? (b?.email ?? "—") : null, address: pii ? (address ?? null) : null, masked: !pii };
  }

  // ── Synthèse
  /**
   * Définitions (fuseau Africa/Dakar = UTC) :
   * - commandes reçues = commandes créées dans la période (payées ou non) ;
   * - paiement confirmé = succès enregistré par le prestataire (jamais déduit du navigateur) ; volume confirmé = montants capturés ;
   * - ventes brutes = produits des colis retenus des commandes confirmées de la période, hors livraison ;
   * - soldes du registre (commission, livraison, fonds clients, dû aux vendeurs) = états à l'instant de la consultation, jamais additionnés entre eux.
   */
  adminSummary(user: User, q: { from?: number; to?: number } = {}) {
    const d = this.need(user, "dashboard.view"); if (d) return d;
    const D = Marketplace.DAY;
    const now = this.o.now();
    const to = q.to ?? now + 1;
    const from = q.from ?? to - 30 * D;
    if (![from, to].every(Number.isFinite) || from >= to || to - from > 366 * D) return fail("INVALID_INPUT", "Période invalide (366 jours maximum)");
    const showFinance = !this.need(user, "finance.view");
    const all = [...this.orders.values()];
    const inR = all.filter((o) => o.createdAt >= from && o.createdAt < to);
    const confirmed = inR.filter((o) => this.isCaptured(o));
    const payStatus = (o: Order) => String(this.paymentStatus(o));
    const paymentBreakdown: Record<string, number> = {};
    for (const o of inR) paymentBreakdown[payStatus(o)] = (paymentBreakdown[payStatus(o)] ?? 0) + 1;
    const parcelsInR = inR.flatMap((o) => this.parcelsOf(o)).filter((so) => so.state !== "CREATED" && so.state !== "EXPIRED");
    const statusBreakdown: Record<string, number> = {};
    for (const so of parcelsInR) statusBreakdown[so.state] = (statusBreakdown[so.state] ?? 0) + 1;
    const stores = [...this.stores.values()];
    const sellersByStatus: Record<StoreStatus, number> = { PENDING: 0, APPROVED: 0, SUSPENDED: 0, REJECTED: 0 };
    for (const s of stores) sellersByStatus[s.status]++;
    const activeSellers = new Set(parcelsInR.filter((so) => !Marketplace.NOT_RETAINED.includes(so.state)).map((so) => so.storeId)).size;
    const allParcels = [...this.sellerOrders.values()].filter((so) => so.state !== "CREATED" && so.state !== "EXPIRED");
    const delayed = allParcels.filter((so) => this.isDelayed(so, now));
    const incidents = allParcels.filter((so) => Marketplace.INCIDENT.includes(so.state));
    const pendingProducts = [...this.products.values()].filter((p) => p.moderation === "PENDING").length;
    const claims = [...this.claims.values()];
    const claimsInR = claims.filter((c) => c.createdAt >= from && c.createdAt < to);
    const claimsByStore = new Map<string, number>();
    for (const c of claimsInR) { const so = this.sellerOrders.get(c.sellerOrderId); const n = so ? this.stores.get(so.storeId)?.name ?? "—" : "—"; claimsByStore.set(n, (claimsByStore.get(n) ?? 0) + 1); }
    const anomalies = this.o.payments.anomalies();
    const failed7 = all.filter((o) => now - o.createdAt <= 7 * D && ["FAILED", "EXPIRED"].includes(payStatus(o))).length;
    const series: Array<{ day: string; orders: number; confirmedOrders: number; confirmedVolumeMinor: number | null; newSellers: number }> = [];
    const first = Math.floor(from / D) * D;
    for (let lo = first; lo < to && series.length < 367; lo += D) {
      const hi = lo + D;
      const day = inR.filter((o) => o.createdAt >= lo && o.createdAt < hi);
      const cap = day.filter((o) => this.isCaptured(o));
      series.push({ day: new Date(lo).toISOString().slice(0, 10), orders: day.length, confirmedOrders: cap.length, confirmedVolumeMinor: showFinance ? cap.reduce((t, o) => t + (this.paymentOf(o)?.capturedAmount ?? 0), 0) : null, newSellers: stores.filter((s) => s.createdAt >= lo && s.createdAt < hi).length });
    }
    const L = this.o.payments.ledger;
    const finance = showFinance ? {
      confirmedVolumeMinor: confirmed.reduce((t, o) => t + (this.paymentOf(o)?.capturedAmount ?? 0), 0),
      refundedMinor: inR.reduce((t, o) => t + (this.paymentOf(o)?.refundedAmount ?? 0), 0),
      grossSalesMinor: confirmed.flatMap((o) => this.parcelsOf(o)).filter((so) => !Marketplace.NOT_RETAINED.includes(so.state)).reduce((t, so) => t + so.subtotalMinor, 0),
      balances: {
        customerFundsHeldMinor: L.balance("CUSTOMER_FUNDS_HELD"),
        platformCommissionMinor: L.balance("PLATFORM_COMMISSION"),
        deliveryRevenueMinor: L.balance("DELIVERY_REVENUE"),
        sellerPendingMinor: L.balance("SELLER_PENDING"),
        sellerAvailableMinor: L.balance("SELLER_AVAILABLE"),
      },
    } : null;
    type P = { id: string; priority: 1 | 2 | 3; count: number; title: string; explanation: string; action: string; href: string };
    const priorities: P[] = [];
    const push = (perm: Permission, p: P) => { if (p.count > 0 && !this.need(user, perm)) priorities.push(p); };
    push("claims.view", { id: "claims", priority: 1, count: claims.length, title: "Réclamations clients", explanation: "Des clients ont signalé un problème sur une commande.", action: "Examiner les réclamations et ouvrir le cas correspondant.", href: "/litiges" });
    push("logistics.view", { id: "delivery-incidents", priority: 1, count: incidents.length, title: "Incidents de livraison", explanation: "Livraison échouée ou colis revenu chez le vendeur.", action: "Analyser l'incident et contacter les parties autorisées.", href: "/logistique?filtre=incidents" });
    push("logistics.view", { id: "stuck-orders", priority: 1, count: delayed.length, title: "Commandes en retard", explanation: "Colis restés dans le même état au-delà du seuil de retard.", action: "Ouvrir la commande, comprendre le blocage, escalader si besoin.", href: "/logistique?filtre=retards" });
    push("finance.view", { id: "payment-anomalies", priority: 1, count: anomalies.length, title: "Anomalies de paiement", explanation: "Écarts détectés entre les notifications du prestataire et les paiements attendus.", action: "Examiner chaque anomalie ; ne jamais relancer un paiement ambigu.", href: "/finances/paiements?vue=anomalies" });
    push("sellers.decide", { id: "sellers-pending", priority: 2, count: sellersByStatus.PENDING, title: "Vendeurs à vérifier", explanation: "Inscriptions en attente de décision.", action: "Examiner le dossier puis approuver, refuser ou demander des informations.", href: "/boutiques?statut=PENDING" });
    push("catalog.moderate", { id: "products-pending", priority: 2, count: pendingProducts, title: "Produits à modérer", explanation: "Fiches soumises, invisibles tant qu'elles ne sont pas validées.", action: "Approuver ou rejeter avec un motif.", href: "/moderation" });
    push("finance.view", { id: "payments-failed", priority: 3, count: failed7, title: "Paiements échoués ou expirés (7 jours)", explanation: "Commandes dont le paiement n'a pas abouti.", action: "Consulter la liste ; aucune action de relance automatique.", href: "/finances/paiements?statut=FAILED" });
    priorities.sort((a, b) => a.priority - b.priority || b.count - a.count);
    return ok({
      currency: this.o.currency, period: { from, to, timezone: "Africa/Dakar" }, generatedAt: now,
      orders: { received: inR.length, confirmed: confirmed.length, pendingPayment: inR.filter((o) => ["INITIATED", "PENDING"].includes(payStatus(o))).length, failedPayments: inR.filter((o) => ["FAILED", "EXPIRED"].includes(payStatus(o))).length },
      operations: { delayedParcels: delayed.length, deliveryIncidents: incidents.length, openClaims: claims.length, paymentAnomalies: anomalies.length },
      sellers: { byStatus: sellersByStatus, active: activeSellers },
      catalog: { pendingModeration: pendingProducts },
      finance, paymentBreakdown, statusBreakdown, series,
      claimsByStore: [...claimsByStore.entries()].map(([store, count]) => ({ store, count })).sort((a, b) => b.count - a.count).slice(0, 8),
      priorities,
    });
  }

  // ── Vendeurs
  adminStores(user: User): Result<Store[]> { return this.need(user, "sellers.view") ?? ok([...this.stores.values()]); }

  private storeQuality(store: Store) {
    const parcels = [...this.sellerOrders.values()].filter((so) => so.storeId === store.id && so.state !== "CREATED" && so.state !== "EXPIRED");
    const accepted = parcels.filter((so) => so.history.some((h) => h.state === "ACCEPTED")).length;
    const rejected = parcels.filter((so) => so.state === "REJECTED" || so.state === "REFUND_PENDING" || so.state === "REFUNDED").length;
    const decided = accepted + rejected;
    const claims = [...this.claims.values()].filter((c) => this.sellerOrders.get(c.sellerOrderId)?.storeId === store.id).length;
    const shipped = parcels.filter((so) => ["DELIVERED", "COMPLETED", "RETURN_REQUESTED", "RETURN_TO_SELLER", "DELIVERY_FAILED"].includes(so.state)).length;
    return { orders: parcels.length, acceptanceRate: decided ? accepted / decided : null, refusalRate: parcels.length ? rejected / parcels.length : null, claims, claimRate: shipped ? claims / shipped : null, deliveryIncidents: parcels.filter((so) => Marketplace.INCIDENT.includes(so.state)).length, lastActivityAt: parcels.reduce((m, so) => Math.max(m, this.lastChange(so)), 0) || null };
  }

  adminSellers(user: User, f: { q?: string; status?: string; sort?: string; limit?: number; offset?: number } = {}) {
    const d = this.need(user, "sellers.view"); if (d) return d;
    const needle = (f.q ?? "").trim().toLowerCase();
    const counts: Record<StoreStatus, number> = { PENDING: 0, APPROVED: 0, SUSPENDED: 0, REJECTED: 0 };
    for (const s of this.stores.values()) counts[s.status]++;
    let rows = [...this.stores.values()].map((s) => {
      const owner = this.users.get(s.ownerId);
      const prods = [...this.products.values()].filter((p) => p.storeId === s.id);
      return { id: s.id, name: s.name, slug: s.slug, city: s.city, status: s.status, reviewNote: s.reviewNote, createdAt: s.createdAt, ownerName: owner?.name ?? "—", ownerEmail: owner?.email ?? "—", phone: s.phone, products: prods.length, pendingProducts: prods.filter((p) => p.moderation === "PENDING").length, ...this.storeQuality(s) };
    });
    if (f.status && f.status in counts) rows = rows.filter((r) => r.status === f.status);
    if (needle) rows = rows.filter((r) => [r.id, r.name, r.city, r.ownerEmail, r.ownerName].some((v) => v.toLowerCase().includes(needle)));
    const sorters: Record<string, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
      recent: (a, b) => b.createdAt - a.createdAt, oldest: (a, b) => a.createdAt - b.createdAt, name: (a, b) => a.name.localeCompare(b.name), orders: (a, b) => b.orders - a.orders,
    };
    rows.sort(sorters[f.sort ?? "recent"] ?? sorters["recent"]!);
    return ok({ ...Marketplace.page(rows, f), counts });
  }

  adminSeller(user: User, id: string) {
    const d = this.need(user, "sellers.view"); if (d) return d;
    const s = this.stores.get(id);
    if (!s) return fail("NOT_FOUND", "Boutique introuvable");
    const owner = this.users.get(s.ownerId);
    const prods = [...this.products.values()].filter((p) => p.storeId === s.id);
    const parcels = [...this.sellerOrders.values()].filter((so) => so.storeId === s.id && so.state !== "CREATED" && so.state !== "EXPIRED").sort((a, b) => this.lastChange(b) - this.lastChange(a));
    const claims = [...this.claims.values()].filter((c) => this.sellerOrders.get(c.sellerOrderId)?.storeId === s.id);
    const L = this.o.payments.ledger;
    return ok({
      store: s,
      owner: { name: owner?.name ?? "—", email: owner?.email ?? "—" },
      quality: this.storeQuality(s),
      products: prods.slice(0, 50).map((p) => ({ id: p.id, title: p.title, moderation: p.moderation, published: p.published, priceMinor: p.priceMinor, available: this.o.inventory.available(p.id) })),
      productCount: prods.length,
      recentOrders: parcels.slice(0, 20).map((so) => ({ id: so.id, orderId: so.orderId, state: so.state, subtotalMinor: so.subtotalMinor, at: this.orders.get(so.orderId)?.createdAt ?? 0 })),
      claims: claims.map((c) => ({ id: c.id, sellerOrderId: c.sellerOrderId, reason: c.reason, createdAt: c.createdAt })),
      decisions: this.storeEvents.filter((e) => e.storeId === s.id).reverse().sort((a, b) => b.at - a.at),
      /** Montants dus (registre) : réservés à la finance. Ce ne sont pas des versements. */
      dues: this.need(user, "finance.view") ? null : { pendingMinor: L.balance("SELLER_PENDING", s.id), availableMinor: L.balance("SELLER_AVAILABLE", s.id) },
      allowedDecisions: this.need(user, "sellers.decide") ? [] : this.allowedStoreDecisions(s.status),
    });
  }

  private allowedStoreDecisions(status: StoreStatus): StoreEvent["kind"][] {
    return ({ PENDING: ["APPROVE", "REJECT", "REQUEST_INFO"], APPROVED: ["SUSPEND"], SUSPENDED: ["REACTIVATE"], REJECTED: [] } as Record<StoreStatus, StoreEvent["kind"][]>)[status];
  }

  /** Décision sur une boutique : transitions fixes, motif obligatoire quand la décision est défavorable, rejeu sans effet (409). */
  adminDecideStore(user: User, id: string, input: { decision: string; reason?: string; expectedStatus?: string }): Result<Store> {
    const subject = `store:${id}`;
    const d = this.need(user, "sellers.decide", { action: `décision ${input.decision}`, subject }); if (d) return d;
    const s = this.stores.get(id);
    if (!s) return fail("NOT_FOUND", "Boutique introuvable");
    const kind = input.decision as StoreEvent["kind"];
    const targets: Record<StoreEvent["kind"], StoreStatus> = { APPROVE: "APPROVED", REJECT: "REJECTED", SUSPEND: "SUSPENDED", REACTIVATE: "APPROVED", REQUEST_INFO: "PENDING" };
    if (!(kind in targets)) return fail("INVALID_INPUT", "Décision invalide");
    if (input.expectedStatus && input.expectedStatus !== s.status) return fail("CONFLICT", `Le statut a changé entre-temps (actuellement ${s.status}) : rechargez le dossier`);
    if (!this.allowedStoreDecisions(s.status).includes(kind)) return fail("INVALID_STATE", `Décision impossible : la boutique est ${s.status}`);
    const reason = (input.reason ?? "").trim();
    if (kind !== "APPROVE" && reason.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire pour cette décision");
    if (reason.length > 500) return fail("INVALID_INPUT", "Motif trop long (500 caractères)");
    const from = s.status;
    s.status = targets[kind];
    s.reviewNote = kind === "APPROVE" ? null : reason;
    const ev: StoreEvent = { id: this.id("sev"), storeId: s.id, at: this.o.now(), actor: user.id, actorName: user.name, kind, from, to: s.status, reason };
    this.storeEvents.push(ev);
    this.persistStore(s);
    this.persistStoreEvent(ev);
    this.record(user, `STORE_${kind}`, subject, { reason, before: { status: from }, after: { status: s.status } });
    this.o.onCatalogChange?.(["catalog"]);
    return ok(s);
  }

  /** Compatibilité : l'ancien contrat « changer le statut » passe par les mêmes règles et le même audit. */
  adminSetStore(user: User, id: string, status: StoreStatus, reason?: string): Result<Store> {
    const s = this.stores.get(id);
    if (!s) return this.need(user, "sellers.decide") ?? fail("NOT_FOUND", "Boutique introuvable");
    const decision = status === "APPROVED" ? (s.status === "SUSPENDED" ? "REACTIVATE" : "APPROVE") : status === "SUSPENDED" ? "SUSPEND" : status === "REJECTED" ? "REJECT" : "";
    return this.adminDecideStore(user, id, { decision, ...(reason ? { reason } : {}) });
  }

  // ── Catalogue
  adminProducts(user: User, moderation?: Moderation) {
    const d = this.need(user, "catalog.view"); if (d) return d;
    return ok([...this.products.values()].filter((p) => !moderation || p.moderation === moderation).map((p) => ({ ...this.ownView(p), storeName: this.stores.get(p.storeId)?.name })));
  }

  adminCatalog(user: User, f: { q?: string; moderation?: string; storeId?: string; category?: string; incomplete?: boolean; sort?: string; limit?: number; offset?: number } = {}) {
    const d = this.need(user, "catalog.view"); if (d) return d;
    const needle = (f.q ?? "").trim().toLowerCase();
    const counts: Record<Moderation, number> = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const p of this.products.values()) counts[p.moderation]++;
    let rows = [...this.products.values()].map((p) => ({
      id: p.id, title: p.title, description: p.description.slice(0, 300), category: this.catName(p), storeId: p.storeId, storeName: this.stores.get(p.storeId)?.name ?? "—", moderation: p.moderation, moderationNote: p.moderationNote,
      published: p.published, priceMinor: p.priceMinor, currency: p.currency, available: this.o.inventory.available(p.id), updatedAt: p.updatedAt, incomplete: p.description.trim().length < 20, live: this.visibilityOf(p).live,
    }));
    if (f.moderation && f.moderation in counts) rows = rows.filter((r) => r.moderation === f.moderation);
    if (f.storeId) rows = rows.filter((r) => r.storeId === f.storeId);
    if (f.category) rows = rows.filter((r) => r.category === f.category);
    if (f.incomplete) rows = rows.filter((r) => r.incomplete);
    if (needle) rows = rows.filter((r) => [r.id, r.title, r.storeName, r.category].some((v) => v.toLowerCase().includes(needle)));
    rows.sort(f.sort === "title" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => b.updatedAt - a.updatedAt);
    return ok({ ...Marketplace.page(rows, f), counts, categories: [...new Set([...this.products.values()].map((p) => this.catName(p)))].sort() });
  }

  /** Taxonomie complète (actives et inactives) avec le nombre de produits, pour la gestion des catégories. */
  adminCategories(user: User) {
    const d = this.need(user, "catalog.view"); if (d) return d;
    const counts = new Map<string, number>();
    for (const p of this.products.values()) counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    const total = (id: string) => [...this.taxonomy.keys()].filter((k) => this.inCategory(k, id)).reduce((n, k) => n + (counts.get(k) ?? 0), 0);
    return ok({
      canManage: !this.need(user, "catalog.categories"),
      items: [...this.taxonomy.values()].sort((a, b) => a.order - b.order).map((c) => ({
        id: c.id, name: c.name, parentId: c.parentId, active: c.active, order: c.order, icon: c.icon, attributeCount: c.attributes.length, capabilities: c.capabilities, productCount: total(c.id),
      })),
    });
  }

  adminCreateCategory(user: User, input: { name?: string; parentId?: string | null; order?: number; reason?: string }): Result<CategoryDef> {
    const d = this.need(user, "catalog.categories", { action: "création de catégorie", subject: "category:new" }); if (d) return d;
    const name = (input.name ?? "").trim();
    if (name.length < 2 || name.length > 80) return fail("INVALID_INPUT", "Nom de catégorie : 2 à 80 caractères");
    const parent = input.parentId ? this.taxonomy.get(input.parentId) : undefined;
    if (input.parentId && !parent) return fail("NOT_FOUND", "Catégorie parente introuvable");
    if (parent && this.pathOf(parent.id).length >= 3) return fail("INVALID_INPUT", "Trois niveaux de catégories au maximum");
    if (this.resolveCategory(name)) return fail("CONFLICT", "Une catégorie porte déjà ce nom");
    const order = input.order ?? ((parent ? Math.max(parent.order, ...[...this.taxonomy.values()].filter((c) => c.parentId === parent.id).map((c) => c.order)) : 900) + 1);
    if (!Number.isInteger(order) || order < 0 || order > 9999) return fail("INVALID_INPUT", "Ordre invalide (0 à 9999)");
    let id = slugify(name) || "categorie"; for (let n = 2; this.taxonomy.has(id); n++) id = `${slugify(name)}-${n}`;
    // Une nouvelle catégorie hérite des attributs et capacités de son parent ; ses attributs propres se définissent dans la taxonomie.
    const c: CategoryDef = { id, name, parentId: parent?.id ?? null, order, active: true, attributes: [], capabilities: [], icon: parent?.icon ?? "box" };
    this.taxonomy.set(id, c);
    this.persistCategory(c);
    this.record(user, "CATEGORY_CREATE", `category:${id}`, { reason: input.reason?.trim().slice(0, 300) ?? "", after: { name, parentId: c.parentId, order } });
    this.o.onCatalogChange?.(["catalog"]);
    return ok(c);
  }

  /** Active, désactive, renomme ou réordonne une catégorie. Aucun produit n'est supprimé ni déplacé. */
  adminUpdateCategory(user: User, id: string, input: { name?: string; active?: boolean; order?: number; reason?: string }): Result<CategoryDef> {
    const subject = `category:${id}`;
    const d = this.need(user, "catalog.categories", { action: "modification de catégorie", subject }); if (d) return d;
    const c = this.taxonomy.get(id);
    if (!c) return fail("NOT_FOUND", "Catégorie introuvable");
    const reason = (input.reason ?? "").trim();
    if (reason.length > 300) return fail("INVALID_INPUT", "Motif trop long (300 caractères)");
    const before = { name: c.name, active: c.active, order: c.order };
    const next = { ...before };
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (name.length < 2 || name.length > 80) return fail("INVALID_INPUT", "Nom de catégorie : 2 à 80 caractères");
      const clash = this.resolveCategory(name);
      if (clash && clash.id !== id) return fail("CONFLICT", "Une catégorie porte déjà ce nom");
      next.name = name;
    }
    if (input.order !== undefined) {
      if (!Number.isInteger(input.order) || input.order < 0 || input.order > 9999) return fail("INVALID_INPUT", "Ordre invalide (0 à 9999)");
      next.order = input.order;
    }
    if (input.active !== undefined) {
      if (typeof input.active !== "boolean") return fail("INVALID_INPUT", "Valeur d'activation invalide");
      if (!input.active && c.active && reason.length < 3) return fail("INVALID_INPUT", "Désactiver une catégorie doit être motivé");
      next.active = input.active;
    }
    if (next.name === before.name && next.active === before.active && next.order === before.order) return fail("INVALID_STATE", "Aucun changement");
    Object.assign(c, next);
    this.persistCategory(c);
    this.record(user, "CATEGORY_UPDATE", subject, { reason, before, after: next });
    this.o.onCatalogChange?.(["catalog"]);
    return ok(c);
  }

  adminProduct(user: User, id: string) {
    const d = this.need(user, "catalog.view"); if (d) return d;
    const p = this.products.get(id);
    if (!p) return fail("NOT_FOUND", "Produit introuvable");
    return ok({ product: this.ownView(p), store: { id: p.storeId, name: this.stores.get(p.storeId)?.name ?? "—", status: this.stores.get(p.storeId)?.status ?? "PENDING" }, history: this.modEvents.filter((e) => e.productId === id).reverse().sort((a, b) => b.at - a.at), canModerate: !this.need(user, "catalog.moderate") });
  }

  /** Décision de modération. Le contenu du vendeur n'est jamais modifié. `expectedUpdatedAt` évite d'approuver une fiche changée entre-temps. */
  adminModerate(user: User, id: string, decision: "APPROVED" | "REJECTED", note?: string, expectedUpdatedAt?: number): Result<Product> {
    const subject = `product:${id}`;
    const d = this.need(user, "catalog.moderate", { action: `modération ${decision}`, subject }); if (d) return d;
    const p = this.products.get(id);
    if (!p) return fail("NOT_FOUND", "Produit introuvable");
    if (decision !== "APPROVED" && decision !== "REJECTED") return fail("INVALID_INPUT", "Décision invalide");
    const reason = note?.trim() ?? "";
    if (decision === "REJECTED" && reason.length < 3) return fail("INVALID_INPUT", "Un rejet doit être motivé");
    if (reason.length > 500) return fail("INVALID_INPUT", "Motif trop long (500 caractères)");
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== p.updatedAt) return fail("CONFLICT", "La fiche a été modifiée par le vendeur depuis votre consultation : rechargez-la");
    if (p.moderation === decision && p.moderationNote === (reason || null)) return fail("INVALID_STATE", "Cette décision est déjà enregistrée");
    const from = p.moderation;
    p.moderation = decision;
    p.updatedAt = this.o.now();
    p.moderationNote = reason || null;
    const ev = { id: this.id("mod"), productId: id, at: p.updatedAt, actor: user.id, actorName: user.name, decision, note: reason, from };
    this.modEvents.push(ev);
    this.persistProduct(p);
    this.persistModerationEvent(ev);
    this.record(user, `PRODUCT_${decision}`, subject, { reason, before: { moderation: from }, after: { moderation: decision } });
    this.o.onCatalogChange?.(["catalog"]);
    return ok(p);
  }

  // ── Commandes
  adminOrders(user: User) {
    const d = this.need(user, "orders.view"); if (d) return d;
    return ok([...this.orders.values()].sort((a, b) => b.createdAt - a.createdAt).map((o) => ({ ...this.orderView(o), address: this.need(user, "orders.customer_data") ? null : o.address, buyerId: o.buyerId })));
  }

  adminOrderList(user: User, f: { q?: string; state?: string; payment?: string; storeId?: string; problem?: boolean; from?: number; to?: number; limit?: number; offset?: number } = {}) {
    const d = this.need(user, "orders.view"); if (d) return d;
    const now = this.o.now();
    const needle = (f.q ?? "").trim().toLowerCase();
    const pii = !this.need(user, "orders.customer_data");
    let rows = [...this.orders.values()].map((o) => {
      const parcels = this.parcelsOf(o);
      const p = this.paymentOf(o);
      const buyer = this.users.get(o.buyerId);
      return {
        id: o.id, createdAt: o.createdAt, updatedAt: Math.max(o.createdAt, ...parcels.map((so) => this.lastChange(so))), totalMinor: o.totalMinor, currency: o.currency,
        buyer: pii ? (buyer?.name ?? "—") : null, paymentStatus: String(p?.status ?? "UNKNOWN"), paymentReference: p?.providerReference ?? `${this.o.providerPrefix}_${o.id}`,
        stores: [...new Map(parcels.map((so) => [so.storeId, this.stores.get(so.storeId)?.name ?? "—"])).entries()].map(([id, name]) => ({ id, name })),
        parcels: parcels.map((so) => ({ id: so.id, state: so.state, storeId: so.storeId })), problems: this.orderProblems(o, now),
        _search: [o.id, p?.providerReference ?? `${this.o.providerPrefix}_${o.id}`, ...parcels.map((so) => so.id), ...parcels.map((so) => this.stores.get(so.storeId)?.name ?? ""), ...(pii ? [buyer?.email ?? "", buyer?.name ?? ""] : [])].join(" ").toLowerCase(),
      };
    });
    if (needle) rows = rows.filter((r) => r._search.includes(needle));
    if (f.state) rows = rows.filter((r) => r.parcels.some((x) => x.state === f.state));
    if (f.payment) rows = rows.filter((r) => r.paymentStatus === f.payment);
    if (f.storeId) rows = rows.filter((r) => r.stores.some((x) => x.id === f.storeId));
    if (f.problem) rows = rows.filter((r) => r.problems.length > 0);
    if (f.from !== undefined && Number.isFinite(f.from)) rows = rows.filter((r) => r.createdAt >= f.from!);
    if (f.to !== undefined && Number.isFinite(f.to)) rows = rows.filter((r) => r.createdAt < f.to!);
    rows.sort((a, b) => b.updatedAt - a.updatedAt);
    const pg = Marketplace.page(rows, f);
    return ok({ ...pg, items: pg.items.map(({ _search, ...r }) => r), generatedAt: now });
  }

  adminOrder(user: User, id: string) {
    const d = this.need(user, "orders.view"); if (d) return d;
    const o = this.orders.get(id);
    if (!o) return fail("NOT_FOUND", "Commande introuvable");
    const now = this.o.now();
    const parcels = this.parcelsOf(o);
    const p = this.paymentOf(o);
    const fin = !this.need(user, "finance.view");
    type Ev = { at: number; kind: string; label: string; actor: string | null };
    const timeline: Ev[] = [{ at: o.createdAt, kind: "ORDER_CREATED", label: "Commande créée", actor: "client" }];
    for (const so of parcels) for (const h of so.history) timeline.push({ at: h.at, kind: "PARCEL_STATE", label: `Colis ${so.id} : ${h.state}${h.note ? ` — ${h.note}` : ""}`, actor: h.actor });
    for (const c of this.claims.values()) if (parcels.some((so) => so.id === c.sellerOrderId)) timeline.push({ at: c.createdAt, kind: "CLAIM_OPENED", label: `Réclamation du client : ${c.reason}`, actor: "client" });
    for (const e of this.orderEvents.filter((x) => x.orderId === id)) timeline.push({ at: e.at, kind: "ESCALATED", label: `Escalade par ${e.actorName} : ${e.reason}`, actor: e.actor });
    timeline.sort((a, b) => a.at - b.at);
    const L = this.o.payments.ledger;
    const ids = new Set([o.paymentId, o.id, ...parcels.map((so) => so.id)]);
    return ok({
      id: o.id, createdAt: o.createdAt, totalMinor: o.totalMinor, currency: o.currency,
      buyer: this.buyerView(user, o.buyerId, o.address),
      payment: p ? { id: p.id, status: String(p.status), amountMinor: p.amount, expiresAt: p.expiresAt, ...(fin ? { providerReference: p.providerReference, capturedMinor: p.capturedAmount, refundedMinor: p.refundedAmount, provider: this.o.providerPrefix } : {}), anomalies: this.o.payments.anomalies().filter((a) => a.paymentId === p.id).map((a) => ({ id: a.id, kind: a.kind, detail: a.detail })) } : null,
      parcels: parcels.map((so) => ({ id: so.id, store: { id: so.storeId, name: this.stores.get(so.storeId)?.name ?? "—" }, state: so.state, lines: so.lines, subtotalMinor: so.subtotalMinor, deliveryMinor: so.deliveryMinor, reservations: so.reservationIds.length, settled: so.settled, delayed: this.isDelayed(so, now), sinceAt: this.lastChange(so) })),
      problems: this.orderProblems(o, now),
      timeline,
      /** Écritures du registre liées à la commande (le registre ne porte pas d'horodatage). */
      ledger: fin ? L.list().filter((tx) => tx.postings.some((x) => x.ownerId !== undefined && ids.has(x.ownerId)) || [...ids].some((i) => tx.idempotencyKey.includes(i))).map((tx) => ({ id: tx.id, description: tx.description, postings: tx.postings.map((x) => ({ account: x.account, side: x.side, amountMinor: x.amount })) })) : null,
      canEscalate: !this.need(user, "orders.escalate"),
    });
  }

  /** Escalade : crée (ou retrouve) un cas du Centre d'opérations. Aucun statut de commande n'est modifié. */
  adminEscalateOrder(user: User, orderId: string, reason: string): Result<{ escalated: true }> {
    const subject = `order:${orderId}`;
    const d = this.need(user, "orders.escalate", { action: "escalade", subject }); if (d) return d;
    const o = this.orders.get(orderId);
    if (!o) return fail("NOT_FOUND", "Commande introuvable");
    const r = reason.trim();
    if (r.length < 5 || r.length > 500) return fail("INVALID_INPUT", "Motif obligatoire (5 à 500 caractères)");
    const key = createHash("sha256").update(`${orderId}|${r.toLowerCase()}`).digest("hex").slice(0, 12);
    const first = !this.orderEvents.some((e) => e.orderId === orderId && createHash("sha256").update(`${orderId}|${e.reason.toLowerCase()}`).digest("hex").slice(0, 12) === key);
    if (first) {
      this.orderEvents.push({ orderId, at: this.o.now(), actor: user.id, actorName: user.name, reason: r });
      this.o.onAttention?.({ source: "MANUAL", sourceId: `esc:${orderId}:${key}`, kind: "MANUAL_ESCALATION", detail: `Escalade manuelle sur ${orderId} : ${r}`, orderId, amountMinor: 0 });
      this.record(user, "ORDER_ESCALATED", subject, { reason: r });
    }
    return ok({ escalated: true });
  }

  // ── Finances (lecture seule : aucune opération financière n'est exposée)
  adminPayments(user: User, f: { status?: string; q?: string; view?: string; limit?: number; offset?: number } = {}) {
    const d = this.need(user, "finance.view"); if (d) return d;
    const anomalies = this.o.payments.anomalies();
    const byOrder = new Map([...this.orders.values()].map((o) => [o.id, o]));
    const counts: Record<string, number> = {};
    let rows = this.o.payments.list().map((p) => {
      counts[String(p.status)] = (counts[String(p.status)] ?? 0) + 1;
      const o = byOrder.get(p.orderId);
      return { id: p.id, orderId: p.orderId, providerReference: p.providerReference, provider: this.o.providerPrefix, status: String(p.status), amountMinor: p.amount, currency: p.currency, capturedMinor: p.capturedAmount, refundedMinor: p.refundedAmount, expiresAt: p.expiresAt, orderCreatedAt: o?.createdAt ?? null, anomalies: anomalies.filter((a) => a.paymentId === p.id).map((a) => ({ id: a.id, kind: a.kind, detail: a.detail })) };
    });
    const needle = (f.q ?? "").trim().toLowerCase();
    if (f.status) rows = rows.filter((r) => r.status === f.status);
    if (f.view === "anomalies") rows = rows.filter((r) => r.anomalies.length > 0);
    if (needle) rows = rows.filter((r) => [r.id, r.orderId, r.providerReference].some((v) => v.toLowerCase().includes(needle)));
    rows.sort((a, b) => (b.orderCreatedAt ?? 0) - (a.orderCreatedAt ?? 0));
    return ok({ ...Marketplace.page(rows, f), counts, unlinkedAnomalies: anomalies.filter((a) => !a.paymentId).map((a) => ({ id: a.id, kind: a.kind, detail: a.detail })), generatedAt: this.o.now() });
  }

  /** Soldes du registre, un par ligne et jamais additionnés : fonds clients, commission, livraison, dû aux vendeurs. */
  adminFinance(user: User) {
    const d = this.need(user, "finance.view"); if (d) return d;
    const L = this.o.payments.ledger;
    const cur = this.o.currency;
    return ok({
      currency: this.o.currency, generatedAt: this.o.now(),
      commissionRule: { id: this.commissionRule.id, version: this.commissionRule.version, rateBps: this.commissionRule.rateBps },
      balances: {
        customerFundsHeldMinor: L.balance("CUSTOMER_FUNDS_HELD", undefined, cur), pspClearingMinor: L.balance("PSP_CLEARING", undefined, cur), platformCommissionMinor: L.balance("PLATFORM_COMMISSION", undefined, cur),
        deliveryRevenueMinor: L.balance("DELIVERY_REVENUE", undefined, cur), sellerPendingMinor: L.balance("SELLER_PENDING", undefined, cur), sellerAvailableMinor: L.balance("SELLER_AVAILABLE", undefined, cur), refundReserveMinor: L.balance("REFUND_RESERVE", undefined, cur),
      },
      invariants: { balanced: L.isBalanced(), transactions: L.list().length },
      sellers: [...this.stores.values()].map((s) => ({ id: s.id, name: s.name, status: s.status, pendingMinor: L.balance("SELLER_PENDING", s.id, this.o.currency), availableMinor: L.balance("SELLER_AVAILABLE", s.id, this.o.currency) })).filter((x) => x.pendingMinor !== 0 || x.availableMinor !== 0).sort((a, b) => b.pendingMinor + b.availableMinor - (a.pendingMinor + a.availableMinor)),
    });
  }

  // ── Réclamations et logistique
  adminClaims(user: User, f: { limit?: number; offset?: number } = {}) {
    const d = this.need(user, "claims.view"); if (d) return d;
    const rows = [...this.claims.values()].sort((a, b) => b.createdAt - a.createdAt).map((c) => {
      const so = this.sellerOrders.get(c.sellerOrderId);
      const o = so ? this.orders.get(so.orderId) : undefined;
      return { id: c.id, createdAt: c.createdAt, reason: c.reason, parcelId: c.sellerOrderId, orderId: so?.orderId ?? null, store: so ? { id: so.storeId, name: this.stores.get(so.storeId)?.name ?? "—" } : null, parcelState: so?.state ?? null, amountMinor: so ? so.subtotalMinor + so.deliveryMinor : null, currency: o?.currency ?? this.o.currency, buyer: this.buyerView(user, c.buyerId).name };
    });
    return ok(Marketplace.page(rows, f));
  }

  adminLogistics(user: User, f: { filter?: string; limit?: number; offset?: number } = {}) {
    const d = this.need(user, "logistics.view"); if (d) return d;
    const now = this.o.now();
    const live = [...this.sellerOrders.values()].filter((so) => so.state !== "CREATED" && so.state !== "EXPIRED");
    const groups: Record<string, readonly SellerOrderState[]> = {
      preparation: ["ACCEPTED", "PREPARING"], ready: ["READY_FOR_PICKUP", "PICKUP_ASSIGNED"], transit: ["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
      incidents: ["DELIVERY_FAILED"], returns: ["RETURN_TO_SELLER", "RETURN_REQUESTED"],
    };
    const counts: Record<string, number> = { retards: live.filter((so) => this.isDelayed(so, now)).length };
    for (const [k, v] of Object.entries(groups)) counts[k] = live.filter((so) => v.includes(so.state)).length;
    let rows = live;
    if (f.filter === "retards") rows = live.filter((so) => this.isDelayed(so, now));
    else if (f.filter && groups[f.filter]) rows = live.filter((so) => groups[f.filter!]!.includes(so.state));
    else rows = live.filter((so) => Object.values(groups).some((g) => g.includes(so.state)));
    const list = rows.sort((a, b) => this.lastChange(a) - this.lastChange(b)).map((so) => ({ id: so.id, orderId: so.orderId, store: this.stores.get(so.storeId)?.name ?? "—", state: so.state, sinceAt: this.lastChange(so), ageMs: now - this.lastChange(so), delayed: this.isDelayed(so, now), thresholdMs: this.delayLimit(so.state) ?? null }));
    return ok({ ...Marketplace.page(list, f), counts, generatedAt: now, carrier: null });
  }

  /** Nom affichable d'un compte (journal d'audit). */
  displayName(userId: string): string | null { return this.users.get(userId)?.name ?? null; }

  /** Compte public par identifiant (jamais le sel ni le hash). Utilisé pour rattacher un livreur. */
  findUser(id: string): User | null {
    const u = this.users.get(id);
    return u ? pub(u) : null;
  }

  /** Compte public par e-mail (jamais le sel ni le hash). Utilisé pour rattacher un livreur. */
  findUserByEmail(email: string): User | null {
    const id = this.byEmail.get(email.trim().toLowerCase());
    return id ? this.findUser(id) : null;
  }

  /** Vérification de permission exposée aux routes qui servent des données hors de cette classe (journal d'audit). */
  adminStaffCan(user: User, perm: Permission): Result<true> { return this.need(user, perm) ?? ok(true as const); }

  /** Un compte de personnel existe-t-il déjà ? (amorçage du premier super administrateur, jamais en jeu d'essai). */
  adminExists(): boolean {
    for (const u of this.users.values()) if (u.role === "ADMIN") return true;
    return false;
  }

  // ── Accès du personnel
  adminStaff(user: User) {
    const d = this.need(user, "access.view"); if (d) return d;
    const staff = [...this.users.values()].filter((u) => u.role === "ADMIN").map((u) => ({ id: u.id, name: u.name, email: u.email, staffRole: u.staffRole ?? null, disabled: u.disabled, permissions: permissionsOf(u.staffRole) }));
    return ok({ staff, roles: STAFF_ROLES.map((r) => ({ role: r, label: STAFF_ROLE_LABELS[r], permissions: permissionsOf(r) })), canManage: !this.need(user, "access.manage") });
  }

  /** Changement de rôle ou révocation. Jamais sur soi-même ; le dernier super administrateur actif est protégé ; motif obligatoire ; sessions coupées à la révocation. */
  adminSetStaff(user: User, targetId: string, input: { staffRole?: string | null; disabled?: boolean; reason?: string }): Result<{ id: string; staffRole: StaffRole | null; disabled: boolean }> {
    const subject = `staff:${targetId}`;
    const d = this.need(user, "access.manage", { action: "gestion des accès", subject }); if (d) return d;
    const t = this.users.get(targetId);
    if (!t || t.role !== "ADMIN") return fail("NOT_FOUND", "Membre du personnel introuvable");
    if (t.id === user.id) return fail("FORBIDDEN", "Vous ne pouvez pas modifier votre propre accès");
    const reason = (input.reason ?? "").trim();
    if (reason.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire");
    const nextRole = input.staffRole === undefined ? t.staffRole : input.staffRole === null ? undefined : (STAFF_ROLES as readonly string[]).includes(input.staffRole) ? (input.staffRole as StaffRole) : "INVALID";
    if (nextRole === "INVALID") return fail("INVALID_INPUT", "Rôle inconnu");
    const nextDisabled = input.disabled ?? t.disabled;
    const activeSupers = [...this.users.values()].filter((u) => u.role === "ADMIN" && u.staffRole === "SUPER_ADMIN" && !u.disabled).length;
    const losesSuper = t.staffRole === "SUPER_ADMIN" && !t.disabled && (nextRole !== "SUPER_ADMIN" || nextDisabled);
    if (losesSuper && activeSupers <= 1) return fail("INVALID_STATE", "Impossible : ce compte est le dernier super administrateur actif");
    if (nextRole === t.staffRole && nextDisabled === t.disabled) return fail("INVALID_STATE", "Aucun changement");
    const before = { staffRole: t.staffRole ?? null, disabled: t.disabled };
    if (nextRole) t.staffRole = nextRole; else delete t.staffRole;
    t.disabled = nextDisabled;
    if (t.disabled) {
      for (const [k, v] of [...this.sessions]) if (v.userId === t.id) this.sessions.delete(k);
      if (this.o.store) this.background(this.o.store.deleteSessionsOfUser(t.id));
    }
    this.persistUser(t);
    this.record(user, t.disabled && !before.disabled ? "STAFF_REVOKED" : !t.disabled && before.disabled ? "STAFF_RESTORED" : "STAFF_ROLE_CHANGED", subject, { reason, before, after: { staffRole: t.staffRole ?? null, disabled: t.disabled } });
    return ok({ id: t.id, staffRole: t.staffRole ?? null, disabled: t.disabled });
  }

  /** Outil de test : avance un colis via le transporteur simulé. Réservé à la gestion des accès (super administrateur). */
  async adminAdvance(user: User, sellerOrderId: string) {
    const d = this.need(user, "access.manage");
    if (d) return d;
    return this.simulateCarrierStep(sellerOrderId);
  }

  // ───────────── finances : reversements vendeurs, remboursements, rapprochement ─────────────

  /** Net dû par colis livré d'une boutique : montant lu dans le registre, jamais recalculé côté client. */
  private payoutRows(storeId: string) {
    const now = this.o.now();
    const minPayoutMinor = this.o.minPayoutMinor ?? 0;
    const returnWindowDays = this.returnWindowDays();
    const store = this.stores.get(storeId);
    const rows: Array<{
      sellerOrderId: string; orderId: string; deliveredAt: number | null; currency: string;
      netMinor: number; eligible: boolean; reasons: string[]; holds: string[];
    }> = [];
    for (const so of this.sellerOrders.values()) {
      if (so.storeId !== storeId || !so.settled) continue;
      if (this.batches.claimsFor(so.id)) continue;
      const e = this.earnings(so);
      if (e.basis !== "RECORDED") continue;
      const deliveredAt = this.deliveredAtOf(so);
      const holds = this.gate.reasons(so.orderId);
      const eligibility = payoutEligibility({
        orderPaid: this.isCaptured(this.orders.get(so.orderId)!),
        ...(deliveredAt !== null ? { deliveredAt } : {}),
        now,
        returnWindowDays,
        openDispute: holds.length > 0,
        amountDueMinor: e.netMinor,
        minPayoutMinor,
        sellerVerified: store?.status === "APPROVED",
      });
      rows.push({ sellerOrderId: so.id, orderId: so.orderId, deliveredAt, currency: this.o.currency, netMinor: e.netMinor, eligible: eligibility.eligible, reasons: [...eligibility.reasons], holds });
    }
    return rows.sort((a, b) => (a.deliveredAt ?? 0) - (b.deliveredAt ?? 0));
  }

  private sellerBatchView(b: SettlementBatch) {
    return {
      id: b.id, status: b.status, createdAt: b.createdAt, itemIds: [...b.itemIds], itemCount: b.itemIds.length,
      netMinor: b.netMinor, currency: b.currency, requiresApproval: b.requiresApproval,
      ...(b.approvedAt !== undefined ? { approvedAt: b.approvedAt } : {}),
      ...(b.providerReference ? { providerReference: b.providerReference } : {}),
      failures: [...b.failures],
    };
  }

  /** Reversements du vendeur connecté : colis éligibles, colis bloqués (avec motifs) et lots existants. */
  sellerPayouts(user: User) {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const rows = this.payoutRows(s.value.id);
    return ok({
      currency: this.o.currency,
      minPayoutMinor: this.o.minPayoutMinor ?? 0,
      returnWindowDays: this.returnWindowDays(),
      eligible: rows.filter((r) => r.eligible),
      blocked: rows.filter((r) => !r.eligible),
      batches: this.batches.list().filter((b) => b.sellerId === s.value.id).map((b) => this.sellerBatchView(b)),
    });
  }

  /**
   * Ouvre une demande de reversement (lot) sur des colis éligibles. N'envoie AUCUN argent : un prestataire
   * réel doit confirmer le paiement (voir `markPaid`, qui exige une référence). Un colis ne peut appartenir
   * qu'à un seul lot non annulé.
   */
  sellerRequestPayout(user: User, sellerOrderIds: unknown) {
    const s = this.approvedStore(user);
    if (!s.ok) return s;
    const ids = this.stringIds(sellerOrderIds);
    if (ids.length === 0) return fail("INVALID_INPUT", "Sélectionnez au moins un colis");
    const rows = this.payoutRows(s.value.id);
    const selected = ids.map((id) => rows.find((r) => r.sellerOrderId === id));
    if (selected.some((r) => r === undefined)) return fail("NOT_FOUND", "Colis introuvable, non éligible ou déjà inclus dans un lot");
    const chosen = selected as Array<NonNullable<(typeof selected)[number]>>;
    const ineligible = chosen.filter((r) => !r.eligible);
    if (ineligible.length) return fail("INVALID_STATE", `Reversement impossible : ${ineligible.map((r) => `${r.sellerOrderId} (${r.reasons.join(", ")})`).join(" ; ")}`);
    const total = chosen.reduce((t, r) => t + r.netMinor, 0);
    try {
      const batch = this.batches.create({
        id: this.id("sbt"),
        sellerId: s.value.id,
        currency: this.o.currency,
        itemIds: chosen.map((r) => r.sellerOrderId),
        settlementTotalMinor: total,
        deductionsMinor: 0,
        createdBy: user.id,
        createdAt: this.o.now(),
        ...(this.o.settlementApprovalThresholdMinor !== undefined ? { approvalThresholdMinor: this.o.settlementApprovalThresholdMinor } : {}),
      });
      this.record(user, "SETTLEMENT_REQUESTED", `settlement:${batch.id}`, { after: { sellerId: s.value.id, itemCount: batch.itemIds.length, netMinor: batch.netMinor } });
      return ok(this.sellerBatchView(batch));
    } catch (e) {
      return fail("INVALID_STATE", this.errorText(e));
    }
  }

  /** Actions possibles sur un lot pour un acteur donné : la machine à états décide, l'interface ne fait qu'afficher. */
  private batchActions(b: SettlementBatch, actorId: string): Array<"approve" | "transmit" | "markPaid" | "markFailed" | "retry" | "cancel"> {
    if (b.status === "PENDING_APPROVAL") return b.createdBy === actorId ? ["cancel"] : ["approve", "cancel"];
    if (b.status === "APPROVED") return ["transmit", "cancel"];
    if (b.status === "TRANSMITTED") return ["markPaid", "markFailed"];
    if (b.status === "FAILED") return ["retry", "cancel"];
    return [];
  }

  private batchView(b: SettlementBatch, actorId: string) {
    return {
      id: b.id, sellerId: b.sellerId, sellerName: this.stores.get(b.sellerId)?.name ?? "—",
      currency: b.currency, status: b.status, itemIds: [...b.itemIds], itemCount: b.itemIds.length,
      settlementTotalMinor: b.settlementTotalMinor, deductionsMinor: b.deductionsMinor, netMinor: b.netMinor,
      createdAt: b.createdAt, createdBy: b.createdBy, createdByName: this.displayName(b.createdBy) ?? b.createdBy,
      ...(b.approvedBy ? { approvedBy: b.approvedBy } : {}),
      ...(b.approvedAt !== undefined ? { approvedAt: b.approvedAt } : {}),
      ...(b.providerReference ? { providerReference: b.providerReference } : {}),
      attempts: b.attempts, failures: [...b.failures], requiresApproval: b.requiresApproval,
      allowedActions: this.batchActions(b, actorId),
    };
  }

  /** Lots de reversement (toutes boutiques) : gouvernance en lecture pour les profils financiers. */
  adminSettlements(user: User, f: { status?: string; sellerId?: string } = {}) {
    const d = this.need(user, "finance.view");
    if (d) return d;
    const all = this.batches.list();
    const counts = { DRAFT: 0, PENDING_APPROVAL: 0, APPROVED: 0, TRANSMITTED: 0, PAID: 0, FAILED: 0, CANCELLED: 0 } as Record<SettlementBatchStatus, number>;
    for (const b of all) counts[b.status]++;
    const totalPendingMinor = all.filter((b) => b.status !== "PAID" && b.status !== "CANCELLED").reduce((t, b) => t + b.netMinor, 0);
    const rows = all
      .filter((b) => (!f.status || b.status === f.status) && (!f.sellerId || b.sellerId === f.sellerId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((b) => this.batchView(b, user.id));
    return ok({
      currency: this.o.currency,
      approvalThresholdMinor: this.o.settlementApprovalThresholdMinor ?? null,
      counts,
      totalPendingMinor,
      batches: rows,
      generatedAt: this.o.now(),
    });
  }

  /** Transitions d'un lot. `markPaid` exige une référence de prestataire : rien n'est déclaré payé sans preuve. */
  adminSettlementAction(user: User, id: string, action: string, body: { providerReference?: unknown; reason?: unknown } = {}) {
    const d = this.need(user, "finance.manage", { action: `reversement:${action}`, subject: `settlement:${id}` });
    if (d) return d;
    if (!this.batches.get(id)) return fail("NOT_FOUND", "Lot introuvable");
    const at = this.o.now();
    try {
      if (action === "approve") this.batches.approve(id, user.id, at);
      else if (action === "transmit") this.batches.transmit(id, at);
      else if (action === "markPaid") {
        const ref = typeof body.providerReference === "string" ? body.providerReference.trim() : "";
        if (!ref) return fail("INVALID_INPUT", "Référence du prestataire obligatoire : un lot n'est jamais « payé » sans preuve de paiement");
        this.batches.markPaid(id, ref, at);
      } else if (action === "markFailed") {
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (reason.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire");
        this.batches.markFailed(id, reason);
      } else if (action === "retry") this.batches.retry(id);
      else if (action === "cancel") this.batches.cancel(id);
      else return fail("INVALID_INPUT", "Action inconnue");
    } catch (e) {
      return fail("INVALID_STATE", this.errorText(e));
    }
    const updated = this.batches.get(id)!;
    this.record(user, `SETTLEMENT_${action.toUpperCase()}`, `settlement:${id}`, { after: { status: updated.status, ...(updated.providerReference ? { providerReference: updated.providerReference } : {}) } });
    return ok(this.batchView(updated, user.id));
  }

  /**
   * Prépare un remboursement : inverse (si nécessaire) la répartition vendeur/commission pour que les fonds
   * clients redeviennent disponibles au remboursement. Aucun remboursement n'est exécuté ici : le prestataire
   * confirme par webhook, et le plafond cumulé (retours + litiges) est tenu par le registre.
   */
  adminPrepareRefund(user: User, sellerOrderId: string, amountMinorRaw: unknown, reasonRaw: unknown): Result<RefundPreparation> {
    const so = this.sellerOrders.get(sellerOrderId);
    const subject = `refund:${sellerOrderId}`;
    const d = this.need(user, "finance.manage", { action: "préparation de remboursement", subject });
    if (d) return d;
    if (!so) return fail("NOT_FOUND", "Colis introuvable");
    const order = this.orders.get(so.orderId);
    if (!order) return fail("NOT_FOUND", "Commande introuvable");
    const reason = typeof reasonRaw === "string" ? reasonRaw.trim() : "";
    if (reason.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire");
    const amountMinor = Number(amountMinorRaw);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return fail("INVALID_INPUT", "Montant invalide");
    const p = this.paymentOf(order);
    if (!p || p.capturedAmount === null) return fail("INVALID_STATE", "Paiement non encaissé : rien à rembourser");
    // Périmètre : la préparation inverse la répartition ARTICLES (vendeur + commission). Les frais de
    // livraison relèvent d'une ligne distincte : les inclure ici fausserait la part vendeur (ils ne lui
    // ont pas été attribués). Décision métier à valider pour un remboursement tout compris.
    if (amountMinor > so.subtotalMinor) return fail("INVALID_INPUT", `La préparation couvre au plus les articles (${so.subtotalMinor} ${this.o.currency}) ; les frais de livraison sont traités séparément`);
    const allocationKey = `refund:${so.id}`;
    // Le plafond tient compte des remboursements déjà partis et des réservations des AUTRES préparations
    // (retours + litiges cumulés). Un rejeu de la même préparation ne consomme pas deux fois le plafond.
    let remaining = maxRefundableMinor({ capturedMinor: p.capturedAmount, alreadyRefundedMinor: p.refundedAmount, reservedMinor: this.refundAllocations.allocatedFor(order.id) - (this.refundAllocations.has(allocationKey) ? amountMinor : 0) });
    if (!this.refundAllocations.has(allocationKey)) {
      if (amountMinor > remaining) return fail("INVALID_STATE", `Montant supérieur au plafond remboursable (${remaining} ${this.o.currency})`);
      if (!this.refundAllocations.allocate(allocationKey, order.id, amountMinor, p.capturedAmount)) return fail("INVALID_STATE", "Plafond de remboursement de la commande déjà atteint");
      remaining -= amountMinor;
    }
    const e = this.earnings(so);
    let reservedResult: ReturnType<typeof reserveRefund>;
    try {
      reservedResult = reserveRefund(this.o.payments.ledger, so.id, {
        orderId: so.orderId,
        sellerId: so.storeId,
        currency: this.o.currency,
        // Base de commission = sous-total articles (identique à `settle()`) : la part vendeur reprise
        // correspond exactement au net qui lui a été crédité. Les frais de livraison restent hors périmètre.
        grossMinor: so.subtotalMinor,
        commissionMinor: e.commissionMinor,
      }, amountMinor);
    } catch (err) {
      return fail("INVALID_STATE", this.errorText(err));
    }
    if (reservedResult.kind === "SELLER_BALANCE_INSUFFICIENT") return fail("INVALID_STATE", `Solde vendeur insuffisant : manque ${reservedResult.shortfallMinor} ${this.o.currency}`);
    this.record(user, "REFUND_PREPARED", subject, { reason, after: { amountMinor, result: reservedResult.kind, remainingRefundableMinor: remaining } });
    if (reservedResult.kind === "NOT_NEEDED") {
      return ok({ kind: "NOT_NEEDED" as const, amountMinor, refundableMinor: remaining, providerRefundOutstanding: true });
    }
    return ok({ kind: "RESERVED" as const, transactionId: reservedResult.transactionId, sellerPartMinor: reservedResult.sellerPartMinor, commissionPartMinor: reservedResult.commissionPartMinor, replayed: reservedResult.replayed, amountMinor, refundableMinor: remaining, providerRefundOutstanding: true });
  }

  // ── Rapprochement prestataire (relevé fourni par l'opérateur : aucun appel PSP) ──

  private internalTxns(from: number, to: number): InternalTxn[] {
    const out: InternalTxn[] = [];
    const reconStatus = (s: string): "SUCCEEDED" | "PENDING" | "FAILED" =>
      s === "PENDING" ? "PENDING" : s === "SUCCEEDED" || s === "PARTIALLY_REFUNDED" || s === "REFUNDED" || s === "DISPUTED" ? "SUCCEEDED" : "FAILED";
    for (const o of this.orders.values()) {
      if (o.createdAt < from || o.createdAt >= to) continue;
      const p = this.paymentOf(o);
      if (!p) continue;
      out.push({ providerReference: p.providerReference, kind: "CAPTURE", amountMinor: p.amount, currency: p.currency, occurredAt: o.createdAt, status: reconStatus(String(p.status)) });
      if (p.refundedAmount > 0) out.push({ providerReference: p.providerReference, kind: "REFUND", amountMinor: p.refundedAmount, currency: p.currency, occurredAt: o.createdAt, status: "SUCCEEDED" });
    }
    for (const b of this.batches.list()) {
      if (!b.providerReference) continue;
      const at = b.approvedAt ?? b.createdAt;
      if (at < from || at >= to) continue;
      out.push({ providerReference: b.providerReference, kind: "PAYOUT", amountMinor: b.netMinor, currency: b.currency, occurredAt: at, status: b.status === "PAID" ? "SUCCEEDED" : "PENDING" });
    }
    return out;
  }

  private parseStatementLines(input: unknown): Result<ProviderStatementLine[]> {
    if (!Array.isArray(input)) return fail("INVALID_INPUT", "Relevé attendu : tableau de lignes");
    if (input.length > 5000) return fail("INVALID_INPUT", "Relevé trop volumineux (5000 lignes maximum)");
    const KINDS: readonly ReconKind[] = ["CAPTURE", "REFUND", "PAYOUT", "FEE", "CHARGEBACK"];
    const lines: ProviderStatementLine[] = [];
    for (const [i, rawInput] of input.entries()) {
      if (typeof rawInput !== "object" || rawInput === null) return fail("INVALID_INPUT", `Ligne ${i + 1} : objet attendu`);
      const raw = rawInput as Record<string, unknown>;
      const providerReference = typeof raw["providerReference"] === "string" ? raw["providerReference"].trim() : "";
      const kind = raw["kind"];
      const amountMinor = Number(raw["amountMinor"]);
      const currency = typeof raw["currency"] === "string" ? raw["currency"].trim().toUpperCase() : this.o.currency;
      const occurredAt = Number(raw["occurredAt"]);
      if (!providerReference) return fail("INVALID_INPUT", `Ligne ${i + 1} : référence prestataire manquante`);
      if (!KINDS.includes(kind as ReconKind)) return fail("INVALID_INPUT", `Ligne ${i + 1} : type inconnu`);
      if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return fail("INVALID_INPUT", `Ligne ${i + 1} : montant invalide`);
      if (!Number.isFinite(occurredAt)) return fail("INVALID_INPUT", `Ligne ${i + 1} : horodatage invalide`);
      const feeMinor = raw["feeMinor"] === undefined ? undefined : Number(raw["feeMinor"]);
      if (feeMinor !== undefined && (!Number.isSafeInteger(feeMinor) || feeMinor < 0)) return fail("INVALID_INPUT", `Ligne ${i + 1} : frais invalides`);
      const status = raw["status"];
      if (status !== undefined && status !== "SUCCEEDED" && status !== "PENDING" && status !== "FAILED") return fail("INVALID_INPUT", `Ligne ${i + 1} : statut inconnu`);
      lines.push({ providerReference, kind: kind as ReconKind, amountMinor, currency, occurredAt, ...(feeMinor !== undefined ? { feeMinor } : {}), ...(status !== undefined ? { status } : {}) });
    }
    return ok(lines);
  }

  private reconView(run: ReconciliationRun, user: User) {
    return {
      id: run.id, provider: run.provider, periodStart: run.periodStart, periodEnd: run.periodEnd, createdAt: run.createdAt,
      items: run.items.map((i) => ({
        providerReference: i.providerReference, kind: i.kind, currency: i.currency, status: i.status,
        ...(i.internalAmountMinor !== undefined ? { internalAmountMinor: i.internalAmountMinor } : {}),
        ...(i.providerAmountMinor !== undefined ? { providerAmountMinor: i.providerAmountMinor } : {}),
        ...(i.differenceMinor !== undefined ? { differenceMinor: i.differenceMinor } : {}),
        ...(i.feeMinor !== undefined ? { feeMinor: i.feeMinor } : {}),
        notes: [...i.notes],
        ...(i.resolution ? { resolution: { ...i.resolution } } : {}),
      })),
      summary: { ...run.summary, byStatus: { ...run.summary.byStatus } },
      canResolve: can(user.staffRole, "finance.manage"),
    };
  }

  /** Enregistre un relevé prestataire, le confronte au registre interne et gèle les commandes en écart. */
  adminReconcile(user: User, input: { provider?: unknown; periodStart?: unknown; periodEnd?: unknown; lines?: unknown }) {
    const d = this.need(user, "finance.manage", { action: "rapprochement prestataire", subject: "reconciliation:new" });
    if (d) return d;
    const provider = typeof input.provider === "string" && input.provider.trim() ? input.provider.trim() : this.o.providerPrefix;
    const periodStart = Number(input.periodStart), periodEnd = Number(input.periodEnd);
    if (!Number.isFinite(periodStart) || !Number.isFinite(periodEnd) || periodEnd <= periodStart) return fail("INVALID_INPUT", "Période invalide");
    const parsed = this.parseStatementLines(input.lines);
    if (!parsed.ok) return parsed;
    if (parsed.value.length === 0) return fail("INVALID_INPUT", "Relevé vide");
    const run = runReconciliation({ id: this.id("rec"), provider, periodStart, periodEnd, createdAt: this.o.now(), internal: this.internalTxns(periodStart, periodEnd), statement: parsed.value });
    this.reconRuns.set(run.id, run);
    this.refreshReconciliationHolds();
    this.record(user, "RECONCILIATION_RUN", `reconciliation:${run.id}`, { after: { provider, total: run.summary.total, discrepancies: run.summary.discrepancies } });
    return ok(this.reconView(run, user));
  }

  adminReconciliation(user: User, f: { limit?: number; offset?: number } = {}) {
    const d = this.need(user, "finance.view");
    if (d) return d;
    const runs = [...this.reconRuns.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)).map((r) => this.reconView(r, user));
    return ok({ ...Marketplace.page(runs, f), generatedAt: this.o.now() });
  }

  /** Résolution d'une ligne d'écart : explicite et tracée ; le verrou tombe quand le run est intact. */
  adminReconciliationResolve(user: User, runId: string, providerReference: string, kind: string, action: unknown, noteRaw: unknown) {
    const d = this.need(user, "finance.manage", { action: "résolution de rapprochement", subject: `reconciliation:${runId}` });
    if (d) return d;
    const run = this.reconRuns.get(runId);
    if (!run) return fail("NOT_FOUND", "Run de rapprochement introuvable");
    const note = typeof noteRaw === "string" ? noteRaw.trim() : "";
    if (note.length < 3) return fail("INVALID_INPUT", "Un motif est obligatoire");
    const ACTIONS: readonly ReconciliationResolution["action"][] = ["ACCEPT_PROVIDER", "ACCEPT_INTERNAL", "MANUAL_ADJUSTMENT", "ESCALATED"];
    if (!ACTIONS.includes(action as ReconciliationResolution["action"])) return fail("INVALID_INPUT", "Action de résolution inconnue");
    let updated: ReconciliationRun;
    try {
      updated = resolveReconciliationItem(run, providerReference, kind as ReconKind, { by: user.id, at: this.o.now(), note, action: action as ReconciliationResolution["action"] });
    } catch (e) {
      return fail("NOT_FOUND", this.errorText(e));
    }
    this.reconRuns.set(updated.id, updated);
    this.refreshReconciliationHolds();
    this.record(user, "RECONCILIATION_RESOLVED", `reconciliation:${runId}:${providerReference}:${kind}`, { reason: note, after: { action, intact: updated.summary.intact } });
    return ok(this.reconView(updated, user));
  }

  /** Recalcule les verrous « rapprochement » : une commande en écart non résolu ne peut pas être reversée. */
  private refreshReconciliationHolds() {
    const blocked = new Set<string>();
    for (const run of this.reconRuns.values()) {
      for (const item of run.items) {
        if (item.status === "MATCHED" || item.status === "RESOLVED") continue;
        for (const o of this.orders.values()) {
          const p = this.paymentOf(o);
          if (p && p.providerReference === item.providerReference) blocked.add(o.id);
        }
      }
    }
    holdForReconciliation(this.gate, [...blocked]);
    for (const o of this.orders.values()) if (!blocked.has(o.id)) this.gate.removeHold(o.id, "reconciliation");
  }

  /** Verrous actifs d'une commande (diagnostic : pourquoi des fonds ne sont pas disponibles). */
  orderHolds(user: User, orderId: string) {
    const d = this.need(user, "finance.view");
    if (d) return d;
    if (!this.orders.has(orderId)) return fail("NOT_FOUND", "Commande introuvable");
    return ok({ orderId, holds: this.gate.reasons(orderId) });
  }

  private stringIds(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    const ids = input.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
    return [...new Set(ids)].slice(0, 500);
  }

  private errorText(e: unknown): string {
    return e instanceof Error ? e.message : "Opération impossible";
  }
}

export type OrderView = ReturnType<Marketplace["orderView"]>;
const pub = (u: UserRec): User => ({
  id: u.id, email: u.email, name: u.name, role: u.role,
  ...(u.role === "ADMIN" ? { staffRole: u.staffRole, permissions: permissionsOf(u.staffRole) } : {}),
  ...(u.role === "DRIVER" ? { permissions: [DRIVER_PERMISSION] } : {}),
});
