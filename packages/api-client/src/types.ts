/** Types des réponses de l'API (contrat HTTP). Les montants sont en unité mineure (XOF : FCFA entiers). */
export type Role = "BUYER" | "SELLER" | "ADMIN" | "DRIVER";
export interface User {
    id: string;
    email: string;
    name: string;
    role: Role;
    staffRole?: StaffRole;
    permissions?: string[];
}
export type StaffRole = "SUPER_ADMIN" | "OPERATIONS" | "CATALOG_MODERATOR" | "FINANCE" | "SUPPORT" | "LOGISTICS" | "AUDITOR";
export interface ProductImage {
    url: string;
    alt: string;
}
export interface Dimensions {
    length: number;
    width: number;
    height: number;
}
export type AttributeType = "text" | "number" | "enum" | "boolean";
export interface AttributeDef {
    key: string;
    label: string;
    type: AttributeType;
    unit?: string;
    options?: string[];
    filterable?: boolean;
    recommended?: boolean;
}
export type Capability = "spatial_placement" | "virtual_try_on" | "color_preview" | "ar_view" | "size_guide";
export interface CategoryRef {
    slug: string;
    name: string;
}
export type AttributeValue = string | number | boolean;
export interface Product {
    id: string;
    slug: string;
    title: string;
    description: string;
    category: string;
    categorySlug: string;
    categoryPath: CategoryRef[];
    categoryIcon: string;
    brand: string;
    /** Attributs renseignés, déjà formatés pour l'affichage (jamais de champ vide ni de valeur inventée). */
    attributes: Array<{
        key: string;
        label: string;
        value: string;
    }>;
    /** Expériences que la catégorie permet ; `available` seulement si les données exigées existent. */
    experiences: Array<{
        id: Capability;
        available: boolean;
        missing: string[];
    }>;
    priceMinor: number;
    currency: string;
    dimensionsMm: Dimensions | null;
    available: number;
    updatedAt: number;
    images: ProductImage[];
    store: {
        id: string;
        slug: string;
        name: string;
        city: string;
    };
}
export interface Category {
    slug: string;
    name: string;
    count: number;
    parentId: string | null;
    icon: string;
    order: number;
}
export interface CategoryDetail {
    slug: string;
    name: string;
    path: CategoryRef[];
    children: Array<{
        slug: string;
        name: string;
        count: number;
    }>;
    count: number;
    capabilities: Capability[];
    attributes: AttributeDef[];
}
export interface TaxonomyNode {
    id: string;
    name: string;
    parentId: string | null;
    path: string[];
    attributes: AttributeDef[];
    capabilities: Capability[];
}
export interface PublicStore {
    slug: string;
    name: string;
    city: string;
    productCount: number;
    products: Product[];
}
export interface CatalogFeed {
    products: Array<{
        slug: string;
        updatedAt: number;
    }>;
    categories: Array<{
        slug: string;
        count: number;
    }>;
    stores: Array<{
        slug: string;
    }>;
}
export interface AttributeFacet {
    key: string;
    label: string;
    type: AttributeType;
    values: Array<{
        value: string;
        label: string;
        count: number;
    }>;
}
export interface Facets {
    priceMinMinor: number | null;
    priceMaxMinor: number | null;
    stores: Array<{
        slug: string;
        name: string;
        count: number;
    }>;
    brands: Array<{
        name: string;
        count: number;
    }>;
    attributes: AttributeFacet[];
}
export interface ProductList {
    total: number;
    items: Product[];
    facets?: Facets;
}
export interface Suggestions {
    products: Array<{
        slug: string;
        title: string;
        category: string;
    }>;
    categories: Array<{
        slug: string;
        name: string;
    }>;
}
export interface QuoteLine extends Product {
    quantity: number;
    lineMinor: number;
    problem: string | null;
}
export interface Quote {
    lines: QuoteLine[];
    subtotalMinor: number;
    deliveryMinor: number;
    totalMinor: number;
    currency: string;
    valid: boolean;
}
export interface Address {
    fullName: string;
    phone: string;
    city: string;
    line: string;
}
export type ParcelState = "CREATED" | "EXPIRED" | "PAID" | "ACCEPTED" | "REJECTED" | "REFUND_PENDING" | "REFUNDED" | "PREPARING" | "READY_FOR_PICKUP" | "PICKUP_ASSIGNED" | "PICKED_UP" | "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "DELIVERED" | "DELIVERY_FAILED" | "RETURN_TO_SELLER" | "RETURN_REQUESTED" | "COMPLETED" | "CANCELLED";
export interface OrderLine {
    productId: string;
    title: string;
    quantity: number;
    unitMinor: number;
}
export interface Parcel {
    id: string;
    store: string;
    state: ParcelState;
    lines: OrderLine[];
    subtotalMinor: number;
    deliveryMinor: number;
    history: Array<{
        state: ParcelState;
        at: number;
    }>;
}
export interface Order {
    id: string;
    createdAt: number;
    totalMinor: number;
    currency: string;
    address: Address;
    /** État du paiement chez le prestataire (PENDING, SUCCEEDED, FAILED, EXPIRED…). Seul SUCCEEDED vaut « payé ». */
    paymentStatus: string;
    paymentReference: string;
    /** URL de redirection vers la page de paiement du prestataire (Wave/Orange Money), si initiée. */
    paymentUrl?: string;
    parcels: Parcel[];
}
export interface Config {
    currency: string;
    coverage: {
        country: string;
        launch: { id: string; name: string; kind: "REGION" | "COUNTRY" | "SUBREGION" | "CONTINENT" | "WORLD" };
        roadmap: Array<{ id: string; name: string; kind: "REGION" | "COUNTRY" | "SUBREGION" | "CONTINENT" | "WORLD" }>;
    };
    paymentMethods: Array<{
        id: string;
        label: string;
    }>;
    testMode: boolean;
    paymentsAvailable: boolean;
}
export type StoreStatus = "PENDING" | "APPROVED" | "SUSPENDED" | "REJECTED";
export interface Store {
    id: string;
    slug: string;
    ownerId: string;
    name: string;
    city: string;
    status: StoreStatus;
    phone: string;
    description: string;
    address: string;
    pickupNote: string;
    createdAt: number;
    reviewNote: string | null;
}
export type Moderation = "PENDING" | "APPROVED" | "REJECTED";
export interface OwnProduct {
    id: string;
    slug: string;
    storeId: string;
    title: string;
    description: string;
    category: string;
    priceMinor: number;
    currency: string;
    updatedAt: number;
    published: boolean;
    moderation: Moderation;
    moderationNote: string | null;
    dimensionsMm: Dimensions | null;
    onHand: number;
    available: number;
    storeName?: string;
    sku: string;
    lowStockAt: number;
    visibility: {
        live: boolean;
        reasons: string[];
    };
    categoryId: string;
    categoryPath: CategoryRef[];
    brand: string;
    attributes: Record<string, AttributeValue>;
    missingAttributes: string[];
    images: ProductImage[];
}
export interface ProductInput {
    title: string;
    description: string;
    category: string;
    priceMinor: number;
    stock?: number;
    published?: boolean;
    dimensionsMm?: Dimensions | null;
    sku?: string;
    lowStockAt?: number;
    stockReason?: string;
    expectedUpdatedAt?: number;
    brand?: string;
    attributes?: Record<string, AttributeValue>;
}
export interface Earnings {
    basis: "RECORDED" | "ESTIMATE" | "NONE";
    commissionMinor: number;
    netMinor: number;
    commissionBps?: number;
}
export type SellerAction = "accept" | "reject" | "prepare" | "ready";
export interface SellerOrder {
    id: string;
    orderId: string;
    state: ParcelState;
    lines: OrderLine[];
    subtotalMinor: number;
    deliveryMinor: number;
    createdAt: number;
    paymentStatus: string;
    history: Array<{
        state: ParcelState;
        at: number;
        actor: string;
        note?: string;
    }>;
    earnings: Earnings;
    actions: SellerAction[];
    /** null une fois la commande terminée, refusée ou remboursée (minimisation des données client). */
    ship: {
        fullName: string;
        phone: string;
        city: string;
        line: string;
    } | null;
}
export interface SellerOrderDetail extends SellerOrder {
    claims: Array<{
        id: string;
        reason: string;
        createdAt: number;
    }>;
}
export interface Finance {
    currency: string;
    pendingMinor: number;
    availableMinor: number;
    settledOrders: number;
    grossSettledMinor: number;
    commissionSettledMinor: number;
    inProgressEstimateMinor: number;
    commissionBps: number;
    /** Règle de commission en vigueur (versionnée). */
    commissionRule?: { id: string; version: number };
    /** Le vendeur peut demander un reversement (aucun prestataire réel n'est encore branché : paiement confirmé manuellement). */
    payoutsSupported: boolean;
    /** Motifs de verrou actifs sur les fonds en attente (fenêtre de retour, litige, rapprochement). */
    pendingHoldReasons: string[];
    /** Seuil minimal d'un lot de reversement. */
    minPayoutMinor: number;
    /** Durée (jours) avant qu'un colis livré ne devienne reversable. */
    returnWindowDays: number;
}
export interface SellerTransaction {
    id: string;
    at: number | null;
    kind: "SETTLEMENT" | "RELEASE" | "WITHDRAWAL";
    orderId: string | null;
    parcelId: string | null;
    description: string;
    grossMinor: number | null;
    commissionMinor: number | null;
    amountMinor: number;
    currency: string;
    status: "PENDING" | "AVAILABLE" | "PAID_OUT";
    ledgerTransactionId: string;
}
export interface SellerPeriodMetrics {
    orders: number;
    retainedOrders: number;
    grossMinor: number;
    avgBasketMinor: number | null;
    settledNetMinor: number;
    acceptanceRate: number | null;
    refusalRate: number | null;
    cancelledOrders: number;
    returnRate: number | null;
    medianDecisionMs: number | null;
}
export interface TodoItem {
    id: string;
    priority: 1 | 2 | 3;
    count: number;
    title: string;
    detail: string;
    href: string;
}
export interface SellerSummary {
    currency: string;
    period: {
        from: number;
        to: number;
        timezone: string;
    };
    current: SellerPeriodMetrics;
    previous: SellerPeriodMetrics;
    series: Array<{
        day: string;
        orders: number;
        grossMinor: number;
    }>;
    statusBreakdown: Record<string, number>;
    topProducts: Array<{
        productId: string;
        title: string;
        quantity: number;
        revenueMinor: number;
    }>;
    catalog: {
        active: number;
        total: number;
        pendingModeration: number;
        rejected: number;
        drafts: number;
        outOfStock: number;
        lowStock: number;
    };
    todo: TodoItem[];
}
export interface OnboardingStep {
    id: string;
    label: string;
    done: boolean;
    hint: string;
}
export interface SellerProfile {
    store: Store;
    onboarding: {
        steps: OnboardingStep[];
        done: number;
        total: number;
    };
}
export interface StoreProfileInput {
    phone?: string;
    description?: string;
    address?: string;
    pickupNote?: string;
    city?: string;
}
export interface CatalogItem extends OwnProduct {
    sold: number;
}
export interface CatalogPage {
    total: number;
    items: CatalogItem[];
    counts: {
        all: number;
        published: number;
        draft: number;
        pending: number;
        rejected: number;
        out: number;
        low: number;
    };
}
export interface CatalogQuery {
    q?: string;
    status?: string;
    stock?: string;
    sort?: string;
    limit?: number;
    offset?: number;
}
export interface StockMove {
    id: string;
    productId: string;
    title?: string;
    at: number;
    kind: "INITIAL" | "ADJUSTMENT" | "SALE";
    delta: number;
    onHandAfter: number;
    reason: string;
}
export interface StockRow {
    id: string;
    title: string;
    sku: string;
    onHand: number;
    reserved: number;
    available: number;
    lowStockAt: number;
    level: "out" | "low" | "ok";
    published: boolean;
    moderation: Moderation;
}
export interface StockOverview {
    counts: {
        all: number;
        out: number;
        low: number;
    };
    items: StockRow[];
}
export interface ImportResult {
    dryRun: boolean;
    total: number;
    valid: number;
    invalid: number;
    created: number;
    results: Array<{
        line: number;
        ok: boolean;
        error?: string;
        productId?: string;
    }>;
}
export interface SellerClaim {
    id: string;
    sellerOrderId: string;
    orderId: string;
    reason: string;
    createdAt: number;
    state: ParcelState;
    lines: OrderLine[];
    amountMinor: number;
}
export interface Claim {
    id: string;
    sellerOrderId: string;
    reason: string;
    createdAt: number;
}
export interface AdminOrder extends Order {
    buyerId: string;
}
export interface OpsCase {
    id: string;
    source: string;
    kind: string;
    detail: string;
    orderId: string | null;
    amountAtStakeMinor: number;
    severity: "P1" | "P2" | "P3";
    status: "OPEN" | "IN_PROGRESS" | "WAITING" | "PENDING_APPROVAL" | "RESOLVED";
    assignee: string | null;
    createdAt: number;
    dueAt: number;
    escalationLevel: number;
    resolution: {
        code: string;
        note: string;
        by: string;
        at: number;
        approvedBy: string | null;
    } | null;
}
export interface Paged<T> {
    items: T[];
    total: number;
    limit: number;
    offset: number;
}
export interface Priority {
    id: string;
    priority: 1 | 2 | 3;
    count: number;
    title: string;
    explanation: string;
    action: string;
    href: string;
}
export interface AdminSummary {
    currency: string;
    period: {
        from: number;
        to: number;
        timezone: string;
    };
    generatedAt: number;
    orders: {
        received: number;
        confirmed: number;
        pendingPayment: number;
        failedPayments: number;
    };
    operations: {
        delayedParcels: number;
        deliveryIncidents: number;
        openClaims: number;
        paymentAnomalies: number;
    };
    sellers: {
        byStatus: Record<StoreStatus, number>;
        active: number;
    };
    catalog: {
        pendingModeration: number;
    };
    finance: {
        confirmedVolumeMinor: number;
        refundedMinor: number;
        grossSalesMinor: number;
        balances: {
            customerFundsHeldMinor: number;
            platformCommissionMinor: number;
            deliveryRevenueMinor: number;
            sellerPendingMinor: number;
            sellerAvailableMinor: number;
        };
    } | null;
    paymentBreakdown: Record<string, number>;
    statusBreakdown: Record<string, number>;
    series: Array<{
        day: string;
        orders: number;
        confirmedOrders: number;
        confirmedVolumeMinor: number | null;
        newSellers: number;
    }>;
    claimsByStore: Array<{
        store: string;
        count: number;
    }>;
    priorities: Priority[];
    cases: {
        open: number;
        overdue: number;
    } | null;
}
export type StoreDecision = "APPROVE" | "REJECT" | "SUSPEND" | "REACTIVATE" | "REQUEST_INFO";
export interface AdminSellerRow {
    id: string;
    name: string;
    slug: string;
    city: string;
    status: StoreStatus;
    reviewNote: string | null;
    createdAt: number;
    ownerName: string;
    ownerEmail: string;
    phone: string;
    products: number;
    pendingProducts: number;
    orders: number;
    acceptanceRate: number | null;
    refusalRate: number | null;
    claims: number;
    claimRate: number | null;
    deliveryIncidents: number;
    lastActivityAt: number | null;
}
export interface AdminSellerList extends Paged<AdminSellerRow> {
    counts: Record<StoreStatus, number>;
}
export interface AdminSellerDetail {
    store: Store;
    owner: {
        name: string;
        email: string;
    };
    quality: {
        orders: number;
        acceptanceRate: number | null;
        refusalRate: number | null;
        claims: number;
        claimRate: number | null;
        deliveryIncidents: number;
        lastActivityAt: number | null;
    };
    products: Array<{
        id: string;
        title: string;
        moderation: Moderation;
        published: boolean;
        priceMinor: number;
        available: number;
    }>;
    productCount: number;
    recentOrders: Array<{
        id: string;
        orderId: string;
        state: ParcelState;
        subtotalMinor: number;
        at: number;
    }>;
    claims: Claim[];
    decisions: Array<{
        id: string;
        at: number;
        actorName: string;
        kind: StoreDecision;
        from: StoreStatus;
        to: StoreStatus;
        reason: string;
    }>;
    dues: {
        pendingMinor: number;
        availableMinor: number;
    } | null;
    allowedDecisions: StoreDecision[];
}
export interface AdminCatalogRow {
    id: string;
    title: string;
    description: string;
    category: string;
    storeId: string;
    storeName: string;
    moderation: Moderation;
    moderationNote: string | null;
    published: boolean;
    priceMinor: number;
    currency: string;
    available: number;
    updatedAt: number;
    incomplete: boolean;
    live: boolean;
}
export interface AdminCatalogList extends Paged<AdminCatalogRow> {
    counts: Record<Moderation, number>;
    categories: string[];
}
export interface AdminProductDetail {
    product: OwnProduct;
    store: {
        id: string;
        name: string;
        status: StoreStatus;
    };
    history: Array<{
        id: string;
        at: number;
        actorName: string;
        decision: "APPROVED" | "REJECTED";
        note: string;
        from: Moderation;
    }>;
    canModerate: boolean;
}
export interface AdminOrderRow {
    id: string;
    createdAt: number;
    updatedAt: number;
    totalMinor: number;
    currency: string;
    buyer: string | null;
    paymentStatus: string;
    paymentReference: string;
    stores: Array<{
        id: string;
        name: string;
    }>;
    parcels: Array<{
        id: string;
        state: ParcelState;
        storeId: string;
    }>;
    problems: string[];
}
export interface AdminOrderList extends Paged<AdminOrderRow> {
    generatedAt: number;
}
export interface AdminOrderDetail {
    id: string;
    createdAt: number;
    totalMinor: number;
    currency: string;
    buyer: {
        id: string;
        name: string | null;
        email: string | null;
        address: Address | null;
        masked: boolean;
    };
    payment: {
        id: string;
        status: string;
        amountMinor: number;
        expiresAt: number;
        providerReference?: string;
        capturedMinor?: number | null;
        refundedMinor?: number;
        provider?: string;
        anomalies: Array<{
            id: string;
            kind: string;
            detail: string;
        }>;
    } | null;
    parcels: Array<{
        id: string;
        store: {
            id: string;
            name: string;
        };
        state: ParcelState;
        lines: OrderLine[];
        subtotalMinor: number;
        deliveryMinor: number;
        reservations: number;
        settled: boolean;
        delayed: boolean;
        sinceAt: number;
    }>;
    problems: string[];
    timeline: Array<{
        at: number;
        kind: string;
        label: string;
        actor: string | null;
    }>;
    ledger: Array<{
        id: string;
        description: string;
        postings: Array<{
            account: string;
            side: "DEBIT" | "CREDIT";
            amountMinor: number;
        }>;
    }> | null;
    canEscalate: boolean;
}
export interface AdminPaymentRow {
    id: string;
    orderId: string;
    providerReference: string;
    provider: string;
    status: string;
    amountMinor: number;
    currency: string;
    capturedMinor: number | null;
    refundedMinor: number;
    expiresAt: number;
    orderCreatedAt: number | null;
    anomalies: Array<{
        id: string;
        kind: string;
        detail: string;
    }>;
}
export interface AdminPaymentList extends Paged<AdminPaymentRow> {
    counts: Record<string, number>;
    unlinkedAnomalies: Array<{
        id: string;
        kind: string;
        detail: string;
    }>;
    generatedAt: number;
}
export interface AdminFinance {
    currency: string;
    generatedAt: number;
    balances: {
        customerFundsHeldMinor: number;
        pspClearingMinor: number;
        platformCommissionMinor: number;
        deliveryRevenueMinor: number;
        sellerPendingMinor: number;
        sellerAvailableMinor: number;
        refundReserveMinor: number;
    };
    invariants: {
        balanced: boolean;
        transactions: number;
    };
    /** Règle de commission en vigueur (versionnée). */
    commissionRule?: { id: string; version: number; rateBps: number };
    sellers: Array<{
        id: string;
        name: string;
        status: StoreStatus;
        pendingMinor: number;
        availableMinor: number;
    }>;
}
export interface AdminClaim {
    id: string;
    createdAt: number;
    reason: string;
    parcelId: string;
    orderId: string | null;
    store: {
        id: string;
        name: string;
    } | null;
    parcelState: ParcelState | null;
    amountMinor: number | null;
    currency: string;
    buyer: string | null;
}
export interface AdminLogisticsRow {
    id: string;
    orderId: string;
    store: string;
    state: ParcelState;
    sinceAt: number;
    ageMs: number;
    delayed: boolean;
    thresholdMs: number | null;
}
export interface AdminLogistics extends Paged<AdminLogisticsRow> {
    counts: Record<string, number>;
    generatedAt: number;
    carrier: null;
}
export interface StaffMember {
    id: string;
    name: string;
    email: string;
    staffRole: StaffRole | null;
    disabled: boolean;
    permissions: string[];
}
export interface AdminStaff {
    staff: StaffMember[];
    roles: Array<{
        role: StaffRole;
        label: string;
        permissions: string[];
    }>;
    canManage: boolean;
}
export interface AuditItem {
    seq: number;
    at: number;
    actor: string;
    actorName: string | null;
    action: string;
    subject: string;
    detail: unknown;
    hash: string;
}
export interface AuditPage extends Paged<AuditItem> {
    intact: boolean;
    generatedAt: number;
}
export interface AdminCategory {
    id: string;
    name: string;
    parentId: string | null;
    active: boolean;
    order: number;
    icon: string;
    attributeCount: number;
    capabilities: Capability[];
    productCount: number;
}
export interface AdminCategoryList {
    canManage: boolean;
    items: AdminCategory[];
}
export type VehicleType = "PIETON" | "VELO" | "MOTO" | "VOITURE" | "CAMIONNETTE";
export type DriverStatus = "AVAILABLE" | "UNAVAILABLE" | "ON_MISSION" | "SUSPENDED";
export type DriverVerificationStatus = "PENDING" | "VERIFIED" | "REJECTED";
export interface LogisticsGeoPoint {
    lat: number;
    lng: number;
}
export interface LogisticsLocation {
    label: string;
    city: string;
    line: string;
    contactName: string;
    phone: string;
    instructions: string;
    point: LogisticsGeoPoint | null;
}
export interface LogisticsDriverDocument {
    kind: string;
    reference: string;
    at: number;
}
export interface LogisticsDriver {
    id: string;
    accountId: string | null;
    name: string;
    phone: string;
    status: DriverStatus;
    active: boolean;
    vehicle: VehicleType;
    capacity: number;
    zoneIds: string[];
    verification: DriverVerificationStatus;
    documents: LogisticsDriverDocument[];
    createdAt: number;
    updatedAt: number;
}
export type LogisticsParcelState = "PENDING" | "READY_FOR_PICKUP" | "ASSIGNED" | "PICKED_UP" | "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "DELIVERED" | "DELIVERY_FAILED" | "RETURNING" | "RETURNED" | "CANCELLED";
export interface LogisticsParcel {
    id: string;
    reference: string;
    orderId: string;
    sellerOrderId: string;
    storeId: string;
    storeName: string;
    pickup: LogisticsLocation;
    destination: LogisticsLocation;
    state: LogisticsParcelState;
    missionId: string | null;
    description: string;
    weightGrams: number | null;
    instructions: string;
    createdAt: number;
    updatedAt: number;
}
export type MissionType = "DELIVERY" | "RETURN_PICKUP";
export type MissionState = "UNASSIGNED" | "ASSIGNED" | "ACCEPTED" | "AT_PICKUP" | "COLLECTED" | "OUT_FOR_DELIVERY" | "FAILED" | "COMPLETED" | "CANCELLED";
export interface MissionHistoryEntry {
    at: number;
    actor: "SYSTEM" | "DRIVER" | "OPERATOR";
    event: string;
    from: MissionState | null;
    to: MissionState;
    note: string;
}
export interface LogisticsMission {
    id: string;
    reference: string;
    type: MissionType;
    state: MissionState;
    driverId: string | null;
    parcelIds: string[];
    pickup: LogisticsLocation;
    destination: LogisticsLocation;
    zone: string;
    priority: 0 | 1 | 2;
    createdAt: number;
    dueAt: number | null;
    assignedAt: number | null;
    acceptedAt: number | null;
    collectedAt: number | null;
    completedAt: number | null;
    attempts: number;
    deliveryCodeHash: string;
    history: MissionHistoryEntry[];
}
export type FailureReason = "RECIPIENT_ABSENT" | "PHONE_UNREACHABLE" | "ADDRESS_NOT_FOUND" | "ADDRESS_INCORRECT" | "REFUSED" | "DAMAGED_PARCEL" | "MISSING_PARCEL" | "SECURITY_ISSUE" | "VEHICLE_BREAKDOWN" | "WEATHER" | "OTHER";
export type IncidentKind = "DELIVERY_FAILED" | "PARCEL_DAMAGED" | "PARCEL_MISSING" | "SAFETY" | "ACCESS" | "OTHER";
export interface LogisticsIncident {
    id: string;
    missionId: string;
    parcelId: string | null;
    kind: IncidentKind;
    reason: FailureReason | null;
    note: string;
    status: "OPEN" | "RESOLVED";
    reportedBy: string;
    at: number;
    resolution: {
        by: string;
        note: string;
        at: number;
    } | null;
}
export interface DeliveryOverview {
    parcels: Record<LogisticsParcelState, number>;
    missions: Record<MissionState, number>;
    drivers: Record<DriverStatus, number>;
    driversTotal: number;
    incidentsOpen: number;
    overdueMissions: number;
    generatedAt: number;
}
export interface LogisticsEvent {
    id: string;
    at: number;
    actor: string;
    action: string;
    subject: string;
    detail: string;
}
export interface RegisterParcelBody {
    orderId: string;
    sellerOrderId: string;
    storeId: string;
    storeName: string;
    pickup: LogisticsLocation;
    destination: LogisticsLocation;
    description?: string;
    weightGrams?: number | null;
    instructions?: string;
}
export interface CreateMissionBody {
    type: MissionType;
    parcelIds: string[];
    pickup: LogisticsLocation;
    destination: LogisticsLocation;
    zone?: string;
    priority?: 0 | 1 | 2;
    dueAt?: number | null;
}
/** Réponse de création de mission : le code de remise est destiné au destinataire et n'est jamais conservé en clair côté serveur. */
export interface CreatedMission {
    mission: LogisticsMission;
    deliveryCode: string;
}
export interface DriverMissionDetail {
    mission: LogisticsMission;
    parcels: LogisticsParcel[];
}
export type IssueGroup = "ORDER" | "PAYMENT" | "DELIVERY" | "SELLER" | "ACCOUNT";
export type HelpGroup = IssueGroup | "PLATFORM";
export type TicketType = "REQUEST" | "CLAIM" | "DISPUTE" | "INCIDENT";
export type TicketPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type TicketStatus = "OPEN" | "TRIAGE" | "ASSIGNED" | "WAITING_CUSTOMER" | "WAITING_SELLER" | "WAITING_LOGISTICS" | "UNDER_REVIEW" | "ESCALATED" | "RESOLUTION_PROPOSED" | "RESOLVED" | "CLOSED" | "REOPENED";
export type TicketAction = "START_TRIAGE" | "ASSIGN" | "UNASSIGN" | "REQUEST_CUSTOMER" | "REQUEST_SELLER" | "REQUEST_LOGISTICS" | "START_REVIEW" | "PARTY_REPLIED" | "PROPOSE_RESOLUTION" | "CONFIRM" | "RESOLVE" | "CLOSE" | "ESCALATE" | "REOPEN" | "WITHDRAW";
export type SupportActorKind = "CUSTOMER" | "SELLER" | "STAFF";
export type DecisionType = "NONE" | "GESTURE" | "REPLACEMENT" | "REPAIR" | "RETURN" | "REFUND_PARTIAL" | "REFUND_FULL" | "REJECT";
export type DecisionExecutionStatus = "NOT_REQUIRED" | "PENDING" | "EXECUTED";
export interface SupportActor {
    id: string;
    kind: SupportActorKind;
    name: string;
}
export interface SupportParticipant {
    kind: SupportActorKind;
    id: string;
    storeId?: string;
    name: string;
    addedAt: number;
}
export interface SupportMessage {
    id: string;
    author: SupportActor;
    visibility: "PUBLIC" | "INTERNAL";
    body: string;
    attachmentIds: string[];
    createdAt: number;
    authorName: string;
}
export interface SupportEvent {
    id: string;
    at: number;
    kind: string;
    actor: SupportActor | null;
    visibility: "PUBLIC" | "INTERNAL";
    summary: string;
    data?: Record<string, string | number>;
}
export interface SupportAttachment {
    id: string;
    messageId: string | null;
    filename: string;
    mime: string;
    size: number;
    digest: string;
    digestAlgo: string;
    uploadedBy: SupportActor;
    at: number;
}
export interface SupportDecision {
    id: string;
    type: DecisionType;
    rationale: string;
    reviewed: string[];
    refundMinor: number;
    currency: string;
    author: SupportActor;
    at: number;
    requiresApproval: boolean;
    approval: {
        by: SupportActor;
        at: number;
    } | null;
    confirmation: "REQUIRED" | "NONE";
    execution: {
        mode: "NONE" | "MANUAL";
        status: DecisionExecutionStatus;
        reference: string | null;
        by: SupportActor | null;
        at: number | null;
    };
}
export interface SupportOrderFacts {
    orderId: string;
    buyerId: string;
    buyerName: string;
    totalMinor: number;
    currency: string;
    paymentStatus: string;
    createdAt: number;
    stores: Array<{
        id: string;
        name: string;
    }>;
    parcels: Array<{
        id: string;
        storeId: string;
        state: string;
    }>;
}
export interface SupportTicketSummary {
    id: string;
    type: TicketType;
    subject: string;
    category: string;
    categoryLabel: string;
    group: IssueGroup;
    status: TicketStatus;
    statusLabel: string;
    priority: TicketPriority;
    sensitive: boolean;
    authorName: string;
    storeName: string | null;
    orderId: string | null;
    createdAt: number;
    updatedAt: number;
    firstResponseAt: number | null;
    resolutionRemainingMs: number;
    resolutionBreached: boolean;
    assigneeName: string | null;
    lastPublicMessageAt: number | null;
}
export interface SupportTicketDetail extends SupportTicketSummary {
    description: string;
    uniqueCode: string;
    assignee: {
        id: string;
        name: string;
    } | null;
    participants: SupportParticipant[];
    messages: SupportMessage[];
    events: SupportEvent[];
    attachments: SupportAttachment[];
    decisions: SupportDecision[];
    order: SupportOrderFacts | null;
    canReopen: boolean;
    reopenWindowRemainingMs: number;
    actions: Array<{
        action: TicketAction;
        label: string;
        requiresMessage: boolean;
        requiresReason: boolean;
    }>;
}
export interface SupportCategoryInfo {
    id: string;
    group: IssueGroup;
    label: string;
    hint: string;
    requiresOrder: boolean;
    sensitive: boolean;
    evidence: string[];
}
export interface SupportCategories {
    groups: Record<IssueGroup, string>;
    categories: SupportCategoryInfo[];
}
export interface SupportStats {
    open: number;
    byStatus: Record<TicketStatus, number>;
    byPriority: Record<TicketPriority, number>;
    byGroup: Record<IssueGroup, number>;
    sensitive: number;
    firstResponseBreached: number;
    resolutionBreached: number;
    awaitingStaff: number;
    unassigned: number;
    medianFirstResponseMs: number | null;
    generatedAt: number;
}
export interface HelpArticle {
    id: string;
    slug: string;
    title: string;
    group: HelpGroup;
    summary: string;
    body: string;
    relatedCategoryIds: string[];
    tags: string[];
    visibility: "PUBLIC" | "INTERNAL";
    published: boolean;
    source: "BASE" | "CUSTOM";
    updatedAt: number;
    updatedBy: string;
}
export interface HelpHome {
    groups: Array<{
        group: HelpGroup;
        label: string;
        count: number;
    }>;
    popular: Array<{
        slug: string;
        title: string;
        summary: string;
        group: HelpGroup;
    }>;
}
export interface SupportAttachmentInput {
    filename: string;
    mime: string;
    dataBase64: string;
}
export interface CreateTicketBody {
    categoryId: string;
    subject: string;
    description: string;
    orderId?: string | null;
    parcelId?: string | null;
    attachments?: SupportAttachmentInput[];
    idempotencyKey?: string | null;
}

// ───── Finances : lots de reversement vendeurs ─────
export type SettlementBatchStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "TRANSMITTED" | "PAID" | "FAILED" | "CANCELLED";
export interface AdminSettlementBatch {
    id: string;
    sellerId: string;
    sellerName: string;
    currency: string;
    status: SettlementBatchStatus;
    itemIds: string[];
    itemCount: number;
    settlementTotalMinor: number;
    deductionsMinor: number;
    netMinor: number;
    createdAt: number;
    createdBy: string;
    createdByName: string;
    approvedBy?: string;
    approvedAt?: number;
    /** Jamais de valeur tant qu'aucun paiement réel n'a été confirmé par le prestataire. */
    providerReference?: string;
    attempts: number;
    failures: string[];
    requiresApproval: boolean;
    /** Actions réellement possibles pour l'appelant (matrice d'états côté serveur). */
    allowedActions: Array<"approve" | "transmit" | "markPaid" | "markFailed" | "retry" | "cancel">;
}
export interface AdminSettlementList {
    currency: string;
    approvalThresholdMinor: number | null;
    counts: Record<SettlementBatchStatus, number>;
    totalPendingMinor: number;
    batches: AdminSettlementBatch[];
    generatedAt: number;
}
export interface AdminSettlementBody {
    sellerId: string;
    itemIds: string[];
    settlementTotalMinor: number;
    deductionsMinor: number;
}
export interface SellerSettlementBatchRow {
    id: string;
    status: SettlementBatchStatus;
    createdAt: number;
    itemIds: string[];
    itemCount: number;
    netMinor: number;
    currency: string;
    requiresApproval: boolean;
    approvedAt?: number;
    providerReference?: string;
    failures: string[];
}
export interface SellerPayoutRow {
    sellerOrderId: string;
    orderId: string;
    deliveredAt: number | null;
    currency: string;
    netMinor: number;
    eligible: boolean;
    reasons: string[];
    holds: string[];
}
export interface SellerPayouts {
    currency: string;
    minPayoutMinor: number;
    returnWindowDays: number;
    eligible: SellerPayoutRow[];
    blocked: SellerPayoutRow[];
    batches: SellerSettlementBatchRow[];
}
export interface RefundPreparation {
    kind: "RESERVED" | "NOT_NEEDED";
    amountMinor: number;
    refundableMinor: number;
    /** Toujours vrai : le prestataire doit encore confirmer le remboursement. */
    providerRefundOutstanding: boolean;
    transactionId?: string;
    sellerPartMinor?: number;
    commissionPartMinor?: number;
    replayed?: boolean;
}

// ───── Finances : rapprochement prestataire ─────
export type ReconKind = "CAPTURE" | "REFUND" | "PAYOUT" | "FEE" | "CHARGEBACK";
export type ReconStatusValue = "SUCCEEDED" | "PENDING" | "FAILED";
export type ReconciliationItemStatus = "MATCHED" | "INTERNAL_ONLY" | "PROVIDER_ONLY" | "AMOUNT_MISMATCH" | "CURRENCY_MISMATCH" | "STATUS_MISMATCH" | "DUPLICATE_SUSPECTED" | "RESOLVED";
export interface ReconciliationResolution {
    by: string;
    at: number;
    note: string;
    action: "ACCEPT_PROVIDER" | "ACCEPT_INTERNAL" | "MANUAL_ADJUSTMENT" | "ESCALATED";
}
export interface ReconciliationItem {
    providerReference: string;
    kind: ReconKind;
    currency: string;
    status: ReconciliationItemStatus;
    internalAmountMinor?: number;
    providerAmountMinor?: number;
    differenceMinor?: number;
    feeMinor?: number;
    notes: string[];
    resolution?: ReconciliationResolution;
}
export interface ReconciliationSummary {
    total: number;
    matched: number;
    discrepancies: number;
    byStatus: Record<ReconciliationItemStatus, number>;
    internalTotalMinor: number;
    providerTotalMinor: number;
    differenceMinor: number;
    intact: boolean;
}
export interface AdminReconciliationRun {
    id: string;
    provider: string;
    periodStart: number;
    periodEnd: number;
    createdAt: number;
    items: ReconciliationItem[];
    summary: ReconciliationSummary;
    canResolve: boolean;
}
export interface AdminReconciliationList extends Paged<AdminReconciliationRun> {
    generatedAt: number;
}
export interface ReconciliationUploadBody {
    provider: string;
    periodStart: number;
    periodEnd: number;
    lines: Array<{
        providerReference: string;
        kind: ReconKind;
        amountMinor: number;
        currency: string;
        occurredAt: number;
        feeMinor?: number;
        status?: ReconStatusValue;
    }>;
}
export interface ReconciliationResolveBody {
    providerReference: string;
    kind: ReconKind;
    note: string;
    action: ReconciliationResolution["action"];
}
