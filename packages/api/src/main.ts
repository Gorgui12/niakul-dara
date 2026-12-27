import { getCountryConfig } from "@nakul/config-country";
import { openPostgresCore } from "@nakul/db";
import { DeliveryService, type DeliveryStorePort } from "@nakul/delivery";
import { FakeCarrier, ShipmentService } from "@nakul/fulfillment";
import { Inventory } from "@nakul/inventory";
import { Ledger } from "@nakul/ledger";
import { DEV_PASSWORD, Marketplace, opsRoleOf, seedDev, type OrderStorePort, type Role, type User } from "@nakul/marketplace";
import { OperationsCenter, type IngestInput, type ShipmentAnomalyLike } from "@nakul/operations";
import { FakeProvider, PaymentService, UnitechPayProvider, type PaymentPort, type PaymentProvider } from "@nakul/payments";
import { SupportCenter, type Viewer } from "@nakul/support";
import { createApp, type OpsPort } from "./app.js";
import { loadConfig, type ServerConfig } from "./config.js";
import { syncMission } from "./delivery-bridge.js";
import { createPaymentInitiation } from "./payment-runtime.js";
import { RateLimiter } from "./rate-limit.js";

function paymentProviderFor(cfg: ServerConfig): PaymentProvider {
  const unitechPay = cfg.paymentProvider === "unitechpay" ? cfg.unitechPay : null;
  return unitechPay
    ? new UnitechPayProvider({
        apiKey: unitechPay.apiKey,
        baseUrl: unitechPay.baseUrl,
        currency: unitechPay.currency,
        mode: unitechPay.mode,
        feesPayer: unitechPay.feesPayer,
      })
    : new FakeProvider(cfg.pspWebhookSecret);
}

async function configureUnitechWebhook(cfg: ServerConfig): Promise<void> {
  const provider = paymentProviderFor(cfg);
  if (!(provider instanceof UnitechPayProvider) || !cfg.unitechPay?.webhookUrl) return;
  try {
    await provider.configureWebhook(cfg.unitechPay.webhookUrl);
    console.log(JSON.stringify({ t: new Date().toISOString(), event: "UNITECHPAY_WEBHOOK_CONFIGURED" }));
  } catch (error) {
    console.warn(JSON.stringify({ t: new Date().toISOString(), event: "UNITECHPAY_WEBHOOK_FAILED", message: error instanceof Error ? error.message : "unknown" }));
  }
}

/** Services injectés quand la persistance durable est active (sinon `buildApp` crée les services mémoire). */
import type { MarketplaceStorePort } from "@nakul/marketplace";

export interface InjectedServices {
  payments: PaymentService;
  finance?: PaymentPort;
  orders?: OrderStorePort;
  marketStore?: MarketplaceStorePort;
  deliveryStore?: DeliveryStorePort;
  ops?: OpsPort;
  shipmentAnomalies?: () => ShipmentAnomalyLike[] | Promise<ShipmentAnomalyLike[]>;
  ready?: () => Promise<{ database: boolean; schemaMigrations: number }>;
}

/** Assemble l'application. Séparé de `main` pour que les tests d'API démarrent la même chose que le vrai serveur. */
export function buildApp(cfg: ServerConfig, now: () => number = () => Date.now(), log?: Parameters<typeof createApp>[0]["log"], injected?: InjectedServices) {
  const provider = paymentProviderFor(cfg);
  const payments = injected?.payments ?? new PaymentService(new Ledger(), provider);
  const ops: OpsPort = injected?.ops ?? new OperationsCenter(now);
  const pendingOps: Promise<unknown>[] = [];
  const trackOps = <T>(value: T | Promise<T>): void => {
    const pending = Promise.resolve(value);
    pending.catch(() => undefined);
    pendingOps.push(pending);
  };
  const flushOps = async (): Promise<void> => { await Promise.all(pendingOps.splice(0)); };
  const ingest = (input: IngestInput): void => { trackOps(ops.ingest(input)); };
  const inventory = new Inventory();
  // Invalidation du cache du storefront : regroupée (au plus un appel par seconde), jamais bloquante, échec toléré
  // (le cache expire de toute façon via `revalidate`).
  let pending: ReturnType<typeof setTimeout> | null = null;
  const notifyStorefront = (tags: string[]) => {
    if (!cfg.revalidate || pending) return;
    const { url, secret } = cfg.revalidate;
    pending = setTimeout(() => {
      pending = null;
      fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-revalidate-secret": secret }, body: JSON.stringify({ tags }) }).catch(() => undefined);
    }, 1000);
    pending.unref?.();
  };
  // La devise et le taux de commission proviennent de la configuration pays (une seule source de vérité).
  // `deliveryFeeMinor` reste une hypothèse locale tant que la grille tarifaire La Poste n'est pas contractualisée.
  const country = getCountryConfig("SN");
  const market = new Marketplace({
    onCatalogChange: notifyStorefront,
    ...(cfg.cloudinary ? { cloudinaryCloudName: cfg.cloudinary.cloudName } : {}),
    now, inventory, payments,
    ...(injected?.finance ? { finance: injected.finance } : {}),
    ...(injected?.orders ? { orders: injected.orders } : {}),
    ...(injected?.marketStore ? { store: injected.marketStore } : {}),
    commissionBps: country.defaultCommissionBps,
    commissionRule: { id: `country:${country.country}`, version: 1, effectiveFrom: 0, rateBps: country.defaultCommissionBps, fixedMinor: 0, currency: country.currency.code, basis: "ITEM_SUBTOTAL", scope: {} },
    deliveryFeeMinor: 2000, currency: country.currency.code,
    paymentTtlMinutes: cfg.unitechPay?.mode === "checkout" ? 60 : 15,
    // Politique de rétractation / retours issue de la configuration pays (source de vérité) : les fonds
    // vendeur ne deviennent reversables qu'après cette fenêtre, sauf litige. Le seuil d'approbation à deux
    // regards suit la même source qu'un éventuel plafond ; `minPayoutMinor` reste une hypothèse locale.
    returnWindowDays: country.returnPolicy.returnRequestWindowDays,
    sessionTtlMs: 7 * 24 * 3_600_000, providerPrefix: cfg.paymentProvider,
    audit: (e) => { trackOps(ops.audit.append(now(), e.actor, e.action, e.subject, e.detail)); },
    onAttention: (c) => { ingest({ source: c.source, sourceId: c.sourceId, kind: c.kind, detail: c.detail, orderId: c.orderId, amountAtStakeMinor: c.amountMinor }); },
  });

  const delivery = new DeliveryService(now, undefined, undefined, injected?.deliveryStore);
  const sync = async (missionId: string) => { await syncMission(market, delivery, missionId); };

  // Centre de support : les faits de commande sont relus en direct (aucune copie), les décisions
  // financières restent manuelles, et les dossiers sensibles remontent au centre d'opérations.
  const roleOfKind = (k: Viewer["kind"]): Role => (k === "STAFF" ? "ADMIN" : k === "SELLER" ? "SELLER" : "BUYER");
  const asUser = (v: Viewer): User => ({ id: v.id, email: "", name: v.name, role: roleOfKind(v.kind), ...(v.permissions ? { permissions: v.permissions as NonNullable<User["permissions"]> } : {}) });
  const support = new SupportCenter({
    now,
    orderFacts: (v, orderId) => market.orderFacts({ id: v.id, role: roleOfKind(v.kind) }, orderId),
    ops: (r) => { ingest({ source: r.source, sourceId: r.sourceId, kind: r.kind, detail: r.detail, ...(r.orderId ? { orderId: r.orderId } : {}), amountAtStakeMinor: r.amountMinor }); },
    audit: (e) => { trackOps(ops.audit.append(now(), e.actorId, e.action, e.subject, e.detail ?? "")); },
    legacyClaim: (v, sellerOrderId, reason) => { const r = market.openClaim(asUser(v), sellerOrderId, reason); return r.ok ? r.value.id : null; },
    seedHelp: true,
  });

  const seeded = cfg.devMode ? seedDev(market, inventory) : null;
  if (cfg.devMode) {
    // Livreur d'essai : compte DRIVER relié à une fiche vérifiée, pour exercer l'application livreur.
    const account = market.createUser("livreur@nakul.test", DEV_PASSWORD, "Livreur Test", "DRIVER");
    const driver = delivery.registerDriver({ name: "Livreur Test", phone: "+221770000001" });
    delivery.linkAccount(driver.id, account.id);
    delivery.decideDriver(driver.id, "VERIFIED", "seed");
    delivery.setAvailability(driver.id, "AVAILABLE");
  }
  const paymentMethods = cfg.paymentProvider === "unitechpay"
    ? [
        { id: "mobile_money_wave", label: "Wave" },
        { id: "mobile_money_orange", label: "Orange Money" },
      ]
    : [];
  // Initiation réelle (redirection Wave/Orange Money) uniquement si un vrai prestataire est branché.
  const paymentInitiation = provider instanceof UnitechPayProvider
    ? createPaymentInitiation({
        payments,
        ...(injected?.finance ? { port: injected.finance } : {}),
        initiator: provider, storefrontUrl: cfg.storefrontUrl, now,
        applyEffects: injected?.finance ? (e) => market.syncEffects(e) : (e) => market.applyEffects(e),
      })
    : null;
  const app = createApp({
    payments,
    ...(injected?.finance ? { paymentAnomalies: () => injected.finance!.anomalies() } : {}),
    ...(injected?.shipmentAnomalies ? { shipmentAnomalies: injected.shipmentAnomalies } : {}),
    paymentProvider: provider, shipments: new ShipmentService(new FakeCarrier(cfg.carrierWebhookSecret)), ops,
    tokenSecret: cfg.tokenSecret, now,
    limits: { webhooks: new RateLimiter(100, 50, now), ops: new RateLimiter(30, 5, now) },
    ...(log ? { log } : {}),
    ...(injected?.ready ? { ready: injected.ready } : {}),
    shop: {
      market, payments, delivery: { service: delivery, sync }, now, allowedOrigins: cfg.allowedOrigins, secureCookies: cfg.production, sessionTtlMs: 7 * 24 * 3_600_000,
      ...(injected?.finance ? { finance: injected.finance } : {}),
      paymentInitiation,
      support: { center: support, sellerStoreId: (u) => { const r = market.sellerProfile(u); return r.ok ? r.value.store.id : null; } },
      // Wave et Orange Money via UnitechPay quand le prestataire réel est actif ; vide en mode factice.
      paymentMethods,
      test: cfg.devMode && provider instanceof FakeProvider ? { provider, now } : null,
      limits: { auth: new RateLimiter(10, 0.2, now), checkout: new RateLimiter(10, 0.5, now), images: new RateLimiter(20, 0.5, now) },
      applyEffects: (e) => market.applyEffects(e),
      flushOps,
      opsSummary: async (u) => { const r = opsRoleOf(u.staffRole); if (!r) return null; const q = await ops.queue({ id: u.id, role: r }); return { open: q.length, overdue: q.filter((c) => now() > c.dueAt).length }; },
      cloudinary: cfg.cloudinary,
      audit: {
        list: async (f) => {
          const limit = Math.min(Math.max(f.limit ?? 50, 1), 200); const offset = Math.max(f.offset ?? 0, 0);
          const all = [...await ops.audit.list()].reverse().filter((e) => (!f.actor || e.actor === f.actor) && (!f.action || e.action === f.action) && (!f.subject || e.subject.includes(f.subject)));
          const parse = (d: string): unknown => { try { return JSON.parse(d); } catch { return d; } };
          return {
            items: all.slice(offset, offset + limit).map((e) => ({ seq: e.seq, at: e.at, actor: e.actor, actorName: e.actor === "system" ? "Système" : market.displayName(e.actor), action: e.action, subject: e.subject, detail: parse(e.detail), hash: e.hash.slice(0, 12) })),
            total: all.length, limit, offset, intact: (await ops.audit.verify()) === null, generatedAt: now(),
          };
        },
      },
    },
  });
  return { app, market, payments, ops, inventory, delivery, support, seeded, flushOps };
}

/**
 * Variante asynchrone : ouvre PostgreSQL quand `PERSISTENCE=postgres`, hydrate le cache de lecture
 * (paiements, ledger, commandes, logistique) puis assemble exactement la même application que `buildApp`.
 * En mode mémoire, délègue directement à `buildApp`.
 */
export async function buildAppAsync(cfg: ServerConfig, now: () => number = () => Date.now(), log?: Parameters<typeof createApp>[0]["log"]) {
  if (cfg.persistence !== "postgres" || !cfg.databaseUrl) return buildApp(cfg, now, log);
  const provider = paymentProviderFor(cfg);
  const core = await openPostgresCore({
    url: cfg.databaseUrl,
    provider,
    pool: { max: cfg.databasePoolMax },
    now,
  });
  const ready = async () => {
    try {
      await core.db.query("SELECT 1");
    } catch {
      return { database: false, schemaMigrations: 0 };
    }
    try {
      const m = await core.db.query<{ n: string }>("SELECT count(*)::text AS n FROM schema_migrations");
      return { database: true, schemaMigrations: Number(m.rows[0]?.n ?? 0) };
    } catch {
      // Table des migrations absente : aucune migration n'a jamais été appliquée.
      return { database: false, schemaMigrations: 0 };
    }
  };
  try {
    const built = buildApp(cfg, now, log, {
      payments: new PaymentService(new Ledger(), provider),
      finance: core.paymentPort,
      orders: core.orders,
      marketStore: core.marketplace,
      deliveryStore: core.delivery,
      ops: core.ops,
      ready,
    });
    await Promise.all([built.market.hydrate(), built.delivery.hydrate()]);
    return { ...built, close: core.close };
  } catch (error) {
    await core.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Point d'entrée. Échoue vite si la configuration est incomplète.
 * En production, `loadConfig` impose un prestataire de paiement réel (UnitechPay) ; le factice est refusé.
 * La logistique repose sur l'application livreur interne (l'automatisation La Poste est reportée en v2).
 */
/**
 * Amorçage du premier super administrateur (production uniquement, un seul compte : le reste passe par
 * la gestion des accès une fois connecté). Ignoré dès qu'un compte de personnel existe ; les variables
 * nomment les champs, jamais les valeurs, dans les messages.
 */
async function bootstrapFirstAdmin(built: Awaited<ReturnType<typeof buildAppAsync>>, cfg: ServerConfig, env: Record<string, string | undefined>) {
  const email = (env["BOOTSTRAP_ADMIN_EMAIL"] ?? "").trim().toLowerCase();
  const password = env["BOOTSTRAP_ADMIN_PASSWORD"] ?? "";
  const name = (env["BOOTSTRAP_ADMIN_NAME"] ?? "Administrateur initial").trim() || "Administrateur initial";
  const log = (fields: Record<string, unknown>) => console.log(JSON.stringify({ t: new Date().toISOString(), event: "ADMIN_BOOTSTRAP", ...fields }));
  if (!email && !password) return;
  if (!cfg.production) { log({ warning: "ignored_outside_production" }); return; }
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Configuration invalide : BOOTSTRAP_ADMIN_EMAIL (adresse e-mail valide)");
  if (password.length < 8 || password.length > 200) throw new Error("Configuration invalide : BOOTSTRAP_ADMIN_PASSWORD (8 caractères minimum)");
  if (built.market.adminExists()) { log({ warning: "ignored_staff_exists" }); return; }
  const u = built.market.createUser(email, password, name, "ADMIN", "SUPER_ADMIN");
  await built.market.flush();
  await built.ops.audit.append(Date.now(), "system", "ADMIN_BOOTSTRAP", `staff:${u.id}`, email);
  log({ ok: true, id: u.id });
}

export async function main(env: Record<string, string | undefined> = process.env) {
  const cfg = loadConfig(env);
  const built = await buildAppAsync(cfg, () => Date.now(), (e) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e })));
  await bootstrapFirstAdmin(built, cfg, env);
  const server = await built.app.listen(cfg.port);
  void configureUnitechWebhook(cfg);
  setInterval(() => { void built.market.sweep(); }, 30_000).unref();
  setInterval(() => {
    void Promise.resolve(built.ops.escalateOverdue()).catch((error: unknown) => {
      console.log(JSON.stringify({ t: new Date().toISOString(), event: "CASE_ESCALATION_FAILED", message: error instanceof Error ? error.message : "unknown" }));
    });
  }, 60_000).unref();
  console.log(JSON.stringify({ t: new Date().toISOString(), msg: "listening", port: cfg.port, devMode: cfg.devMode, persistence: cfg.persistence }));
  return server;
}
