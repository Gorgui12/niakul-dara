import { createServer, type Server } from "node:http";
import type { ShipmentService } from "@nakul/fulfillment";
import {
  fromPaymentAnomaly, fromShipmentAnomaly,
  type AuditEntry, type CaseErrorCode, type CaseRecord, type CaseResult, type CaseStatus,
  type IngestInput, type Operator, type Role, type Severity, type ShipmentAnomalyLike,
} from "@nakul/operations";
import { receiveNotification, type Anomaly, type PaymentProvider, type PaymentService } from "@nakul/payments";
import { opsRoleOf } from "@nakul/marketplace";
import { verifyToken } from "./auth.js";
import type { RateLimiter } from "./rate-limit.js";
import { shopRoute, sessionUser, type ShopDeps } from "./shop-routes.js";

type MaybePromise<T> = T | Promise<T>;

export interface OpsDashboard {
  open: number;
  byStatus: Record<CaseStatus, number>;
  bySeverity: Record<Severity, number>;
  overdue: number;
  oldestOpenAgeMs: number;
  amountAtStakeMinor: number;
}

/** Frontière du centre d'opérations : l'adaptateur mémoire est synchrone, l'adaptateur PostgreSQL est async. */
export interface OpsPort {
  audit: {
    append(at: number, actor: string, action: string, subject: string, detail?: string): MaybePromise<AuditEntry>;
    list(): MaybePromise<readonly AuditEntry[]>;
    verify(): MaybePromise<number | null>;
  };
  ingest(input: IngestInput): MaybePromise<CaseRecord>;
  queue(op: Operator): MaybePromise<CaseRecord[]>;
  dashboard(): MaybePromise<OpsDashboard>;
  escalateOverdue(): MaybePromise<CaseRecord[]>;
  claim(id: string, op: Operator): MaybePromise<CaseResult>;
  release(id: string, op: Operator): MaybePromise<CaseResult>;
  wait(id: string, op: Operator, note: string): MaybePromise<CaseResult>;
  resolve(id: string, op: Operator, code: string, note: string): MaybePromise<CaseResult>;
  approve(id: string, op: Operator): MaybePromise<CaseResult>;
  rejectResolution(id: string, op: Operator, reason: string): MaybePromise<CaseResult>;
  reassign(id: string, op: Operator, to: Operator): MaybePromise<CaseResult>;
}

export interface AppDeps {
  payments: PaymentService;
  /** Source des anomalies de paiement (défaut : cache mémoire ; PostgreSQL : port durable). */
  paymentAnomalies?: () => MaybePromise<readonly Anomaly[]>;
  /** Source des anomalies de transport (réservé au port d'expédition durable, encore en mémoire). */
  shipmentAnomalies?: () => MaybePromise<readonly ShipmentAnomalyLike[]>;
  /** Rapport de préparation production : connexion base + nombre de migrations appliquées. Absent : `/ready` signale mémoire. */
  ready?: () => Promise<{ database: boolean; schemaMigrations: number }>;
  paymentProvider: PaymentProvider;
  shipments: ShipmentService;
  ops: OpsPort;
  tokenSecret: string;
  /** Boutique (acheteurs, vendeurs, admin). Absent : l'API n'expose que santé, webhooks et opérations. */
  shop?: ShopDeps;
  now: () => number;
  /** Taille maximale d'un corps de requête, en octets. */
  maxBodyBytes?: number;
  /** Limites optionnelles : webhooks par IP, opérations par opérateur (ou par IP avant authentification). */
  limits?: { webhooks?: RateLimiter; ops?: RateLimiter };
  /** Journal d'accès : méthode, chemin, statut. Jamais d'en-têtes ni de corps (secrets). */
  log?: (entry: { method: string; path: string; status: number }) => void;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

const STATUS: Record<CaseErrorCode, number> = {
  UNKNOWN: 404, NOT_ALLOWED: 403, ALREADY_ASSIGNED: 409, INVALID_STATE: 409, INVALID_INPUT: 400, SAME_PERSON: 403, NOT_ASSIGNEE: 403,
};
const json = (status: number, body: unknown): ApiResponse => ({ status, body });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });
const fromCase = (r: CaseResult): ApiResponse =>
  r.ok ? json(200, r.record) : err(STATUS[r.code], r.code, r.message);

export interface RequestInfo {
  /** Adresse du client (derrière un proxy de confiance, celle transmise par ce proxy). */
  ip?: string;
  method: string;
  path: string;
  query?: Record<string, string>;
  headers: Record<string, string | undefined>;
  rawBody: string;
}

/**
 * Cœur HTTP sans dépendance au serveur : testable directement et branché sur node:http par `listen`.
 * Règles : l'identité d'un opérateur vient UNIQUEMENT du jeton (jamais du corps), les webhooks conservent le corps
 * brut pour la vérification de signature, aucune trace d'erreur interne n'est renvoyée.
 */
export function createApp(deps: AppDeps) {
  const maxBody = deps.maxBodyBytes ?? 8_000_000;

  const syncCases = async () => {
    const anomalies = deps.paymentAnomalies ? await deps.paymentAnomalies() : deps.payments.anomalies();
    const shipmentAnomalies = deps.shipmentAnomalies ? await deps.shipmentAnomalies() : deps.shipments.anomalies();
    const inputs = [
      ...anomalies.map((a) => {
        const payment = a.paymentId ? deps.payments.get(a.paymentId) : undefined;
        return fromPaymentAnomaly(a, payment?.orderId, payment?.amount);
      }),
      ...shipmentAnomalies.map((a) => fromShipmentAnomaly(a)),
    ];
    await Promise.all(inputs.map((input) => deps.ops.ingest(input)));
  };

  function authenticate(req: RequestInfo): Operator | null {
    const h = req.headers["authorization"];
    const token = h?.startsWith("Bearer ") ? h.slice(7) : undefined;
    const bearer = verifyToken(token, deps.tokenSecret, deps.now());
    if (bearer || !deps.shop) return bearer;
    // Console admin : une session ADMIN de la boutique équivaut à un opérateur ADMIN (même identité, journalisée).
    const u = sessionUser(req, deps.shop);
    // Le rôle du centre d'opérations découle du rôle de personnel : un compte ADMIN sans permission « cases.handle » n'est pas opérateur.
    const role = u?.role === "ADMIN" ? opsRoleOf(u.staffRole) : null;
    return u && role ? { id: u.id, role } : null;
  }

  function parseJson(raw: string): Record<string, unknown> | null {
    if (raw.trim() === "") return {};
    try {
      const v: unknown = JSON.parse(raw);
      return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  const str = (v: unknown) => (typeof v === "string" ? v : "");

  const tooMany = (wait: number): ApiResponse => ({ status: 429, body: { error: { code: "RATE_LIMITED", message: "Trop de requêtes", retryAfterSeconds: wait } } });

  async function route(req: RequestInfo): Promise<ApiResponse> {
    const { method, path } = req;

    if (deps.shop && (path.startsWith("/api/v1/") || path.startsWith("/dev/"))) {
      const r = await shopRoute(req, deps.shop);
      if (r) return r;
    }
    if (path === "/health") return method === "GET" ? json(200, { status: "ok" }) : err(405, "METHOD_NOT_ALLOWED", "GET uniquement");
    if (path === "/ready") {
      if (method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET uniquement");
      if (!deps.ready) return json(200, { status: "ok", database: null, schemaMigrations: null });
      try {
        const r = await deps.ready();
        return r.database ? json(200, { status: "ok", database: true, schemaMigrations: r.schemaMigrations })
          : json(503, { status: "degraded", error: { code: "DATABASE_UNAVAILABLE", message: "Base injoignable" } });
      } catch {
        return err(503, "DATABASE_UNAVAILABLE", "Base injoignable");
      }
    }

    // --- Webhooks : toujours acquittés une fois traités (le rejeu est sans effet), refusés si signature invalide.
    if (path === "/webhooks/payments" || path === "/webhooks/carrier") {
      if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST uniquement");
      const wait = deps.limits?.webhooks?.take(`wh:${req.ip ?? "?"}`) ?? 0;
      if (wait > 0) return tooMany(wait);
      const signature = req.headers["x-signature"] ?? req.headers["x-unitechpay-signature"];
      let outcome: { status: string; code?: string };
      if (path === "/webhooks/payments") {
        if (deps.shop?.finance) {
          // Persistance durable : le port applique l'événement, met à jour le cache et persiste les commandes.
          outcome = await deps.shop.market.handlePaymentWebhook(req.rawBody, signature);
        } else {
          const o = await receiveNotification(deps.payments, deps.paymentProvider, req.rawBody, signature);
          outcome = o;
          if (o.status === "APPLIED" && deps.shop) deps.shop.applyEffects(o.effects);
        }
      } else {
        outcome = deps.shipments.handleTracking(req.rawBody, signature);
      }
      await syncCases();
      if (outcome.status === "REJECTED") {
        return outcome.code === "INVALID_SIGNATURE" ? err(401, "INVALID_SIGNATURE", "Signature invalide") : err(400, "MALFORMED_EVENT", "Événement mal formé");
      }
      return json(200, { received: true, status: outcome.status });
    }

    // --- Opérations : jeton obligatoire.
    if (path.startsWith("/ops/")) {
      const op = authenticate(req);
      // Avant authentification : limite par IP (freine le bourrage de jetons). Après : par opérateur.
      const wait = deps.limits?.ops?.take(op ? `op:${op.id}` : `anon:${req.ip ?? "?"}`) ?? 0;
      if (wait > 0) return tooMany(wait);
      if (!op) {
        const su = deps.shop ? sessionUser(req, deps.shop) : null;
        // Session valide mais rôle sans accès aux cas : refus explicite (et non « session expirée »).
        if (su?.role === "ADMIN") return err(403, "FORBIDDEN", "Votre rôle ne traite pas les cas opérationnels");
        return err(401, "UNAUTHENTICATED", "Authentification requise");
      }

      if (path === "/ops/queue") return method === "GET" ? json(200, await deps.ops.queue(op)) : err(405, "METHOD_NOT_ALLOWED", "GET uniquement");
      if (path === "/ops/dashboard") return method === "GET" ? json(200, await deps.ops.dashboard()) : err(405, "METHOD_NOT_ALLOWED", "GET uniquement");
      if (path === "/ops/audit/verify") {
        if (method !== "GET") return err(405, "METHOD_NOT_ALLOWED", "GET uniquement");
        if (op.role !== "ADMIN") return err(403, "NOT_ALLOWED", "Réservé aux ADMIN");
        const broken = await deps.ops.audit.verify();
        return json(200, { intact: broken === null, firstCorruptedSeq: broken });
      }
      const m = /^\/ops\/cases\/([^/]+)\/(claim|release|wait|resolve|approve|reject|reassign)$/.exec(path);
      if (m) {
        if (method !== "POST") return err(405, "METHOD_NOT_ALLOWED", "POST uniquement");
        const id = decodeURIComponent(m[1]!);
        const body = parseJson(req.rawBody);
        if (!body) return err(400, "INVALID_JSON", "Corps JSON invalide");
        switch (m[2]) {
          case "claim": return fromCase(await deps.ops.claim(id, op));
          case "release": return fromCase(await deps.ops.release(id, op));
          case "wait": return fromCase(await deps.ops.wait(id, op, str(body.note)));
          case "resolve": return fromCase(await deps.ops.resolve(id, op, str(body.code), str(body.note)));
          case "approve": return fromCase(await deps.ops.approve(id, op));
          case "reject": return fromCase(await deps.ops.rejectResolution(id, op, str(body.reason)));
          case "reassign": {
            const role = str(body.role) as Role;
            return fromCase(await deps.ops.reassign(id, op, { id: str(body.operatorId), role }));
          }
        }
      }
    }
    return err(404, "NOT_FOUND", "Route inconnue");
  }

  async function handle(req: RequestInfo): Promise<ApiResponse> {
    let out: ApiResponse;
    if (Buffer.byteLength(req.rawBody, "utf8") > maxBody) out = err(413, "BODY_TOO_LARGE", "Corps trop volumineux");
    else {
      try {
        out = await route(req);
      } catch {
        // Jamais de détail interne côté client ; le prestataire retentera (le traitement est idempotent).
        out = err(500, "INTERNAL", "Erreur interne");
      }
    }
    deps.log?.({ method: req.method, path: req.path.replace(/^(\/ops\/cases\/)[^/]+/, "$1:id"), status: out.status });
    return out;
  }

  function listen(port: number): Promise<Server> {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let tooBig = false;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > maxBody) { tooBig = true; return; }
        chunks.push(c);
      });
      req.on("end", () => {
        void (async () => {
          const out: ApiResponse = tooBig
            ? err(413, "BODY_TOO_LARGE", "Corps trop volumineux")
            : await handle({
                ip: req.socket.remoteAddress ?? "?",
                method: req.method ?? "GET",
                path: (req.url ?? "/").split("?")[0]!,
                query: Object.fromEntries(new URL(req.url ?? "/", "http://x").searchParams),
                headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
                rawBody: Buffer.concat(chunks).toString("utf8"),
              });
          res.writeHead(out.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...(out.headers ?? {}) });
          res.end(out.status === 204 ? undefined : JSON.stringify(out.body));
        })();
      });
    });
    return new Promise((resolve) => server.listen(port, () => resolve(server)));
  }

  return { handle, listen };
}
