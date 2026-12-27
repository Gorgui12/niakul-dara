import type { DeliveryErrorCode, DeliveryResult, DeliveryService, FailureReason, IncidentKind, Location, MissionType, VehicleType } from "@nakul/delivery";
import { FAILURE_REASONS, INCIDENT_KINDS, MISSION_TYPES, VEHICLE_TYPES } from "@nakul/delivery";
import type { User } from "@nakul/marketplace";
import type { ApiResponse, RequestInfo } from "./app.js";

/**
 * Routes logistiques : console d'exploitation (`/api/v1/admin/logistics/*`) et application livreur
 * (`/api/v1/driver/*`). Toutes les décisions sont prises côté serveur ; l'identité du livreur vient du compte
 * authentifié (jamais du corps), et un compte ne voit QUE ses propres missions.
 *
 * Ce module ne fait pas d'I/O : il traduit les requêtes HTTP en appels au `DeliveryService` et renvoie les
 * résultats. Le pont vers les commandes vendeur est fourni par l'appelant (`sync`).
 */

const STATUS: Record<DeliveryErrorCode, number> = {
  UNKNOWN: 404, NOT_ALLOWED: 403, INVALID_STATE: 409, INVALID_INPUT: 400, ALREADY_ASSIGNED: 409,
  NOT_ASSIGNEE: 403, DRIVER_UNAVAILABLE: 409, DRIVER_SUSPENDED: 409, CAPACITY_EXCEEDED: 409,
  DELIVERY_CODE_INVALID: 400, PROOF_MISSING: 400,
};
const json = (status: number, body: unknown): ApiResponse => ({ status, body });
const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });
const fromDelivery = <T>(r: DeliveryResult<T>, okStatus = 200): ApiResponse =>
  r.ok ? json(okStatus, r.value) : err(STATUS[r.code], r.code, r.message);

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : "");
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);

const asLocation = (v: unknown): Location => {
  const o = obj(v);
  const pt = obj(o["point"]);
  const lat = num(pt["lat"]);
  const lng = num(pt["lng"]);
  return {
    label: s(o["label"]), city: s(o["city"]), line: s(o["line"]),
    contactName: s(o["contactName"]), phone: s(o["phone"]), instructions: s(o["instructions"]),
    point: lat !== undefined && lng !== undefined ? { lat, lng } : null,
  };
};
const asVehicle = (v: unknown): VehicleType => (VEHICLE_TYPES.includes(v as VehicleType) ? (v as VehicleType) : "MOTO");
const asMissionType = (v: unknown): MissionType => (MISSION_TYPES.includes(v as MissionType) ? (v as MissionType) : "DELIVERY");
const asReason = (v: unknown): FailureReason => (FAILURE_REASONS.includes(v as FailureReason) ? (v as FailureReason) : "OTHER");
const asIncidentKind = (v: unknown): IncidentKind => (INCIDENT_KINDS.includes(v as IncidentKind) ? (v as IncidentKind) : "OTHER");

export interface DeliveryCtx {
  delivery: DeliveryService;
  /** Rejoue l'état de la mission sur les commandes vendeur (pont). Appelé après chaque mutation d'état. */
  sync: (missionId: string) => Promise<void>;
  /** Vérifie une permission de personnel. */
  staffCan: (user: User, perm: "logistics.view" | "logistics.manage") => boolean;
  /** Compte public par identifiant (jamais le sel ni le hash). */
  findUser: (id: string) => User | null;
  /** Compte public par e-mail (jamais le sel ni le hash). */
  findUserByEmail: (email: string) => User | null;
  /** Crée un compte de rôle DRIVER (réservé à la console logistique). */
  createDriverAccount: (email: string, password: string, name: string) => User;
  done: (r: ApiResponse) => ApiResponse;
  body: Record<string, unknown>;
  user: User | null;
  query: Record<string, string>;
  /** Date en millisecondes. */
  now: () => number;
}

/** Retourne null si la route n'est pas logistique. */
export async function deliveryRoute(req: RequestInfo, ctx: DeliveryCtx): Promise<ApiResponse | null> {
  const { method, path } = req;
  // Barre oblique finale obligatoire : `GET /api/v1/admin/logistics` (sans segment) reste la page logistique
  // du noyau marketplace, gérée ailleurs ; seuls `/admin/logistics/<ressource>` sont des routes du dernier kilomètre.
  const isAdmin = path.startsWith("/api/v1/admin/logistics/");
  const isDriver = path.startsWith("/api/v1/driver/");
  if (!isAdmin && !isDriver) return null;

  if (isAdmin) return adminRoutes(req, ctx);
  return driverRoutes(req, ctx);
}

async function adminRoutes(req: RequestInfo, ctx: DeliveryCtx): Promise<ApiResponse> {
  const { method, path } = req;
  const u = ctx.user;
  if (!u) return ctx.done(err(401, "UNAUTHENTICATED", "Connexion requise"));
  const perm = method === "GET" ? "logistics.view" : "logistics.manage";
  if (!ctx.staffCan(u, perm)) return ctx.done(err(403, "FORBIDDEN", "Votre rôle ne permet pas cette opération logistique"));
  const D = ctx.delivery;
  const b = ctx.body;
  const q = ctx.query;

  if (path === "/api/v1/admin/logistics/overview" && method === "GET") return ctx.done(json(200, D.overview()));

  // Incidents et journal (lecture)
  if (path === "/api/v1/admin/logistics/incidents" && method === "GET") {
    const status = q["status"] === "OPEN" || q["status"] === "RESOLVED" ? q["status"] : undefined;
    return ctx.done(json(200, D.listIncidents({ ...(status ? { status } : {}), ...(q["missionId"] ? { missionId: q["missionId"] } : {}) })));
  }
  let m = /^\/api\/v1\/admin\/logistics\/incidents\/([^/]+)\/resolve$/.exec(path);
  if (m && method === "POST") return ctx.done(fromDelivery(D.resolveIncident(decodeURIComponent(m[1]!), u.id, s(b["note"]))));
  if (path === "/api/v1/admin/logistics/events" && method === "GET") return ctx.done(json(200, D.events()));

  // Livreurs
  if (path === "/api/v1/admin/logistics/drivers" && method === "GET") {
    const status = q["status"] as never;
    return ctx.done(json(200, D.listDrivers({
      ...(status ? { status } : {}), ...(q["vehicle"] ? { vehicle: asVehicle(q["vehicle"]) } : {}),
      ...(q["zone"] ? { zone: q["zone"] } : {}), ...(q["accountId"] ? { accountId: q["accountId"] } : {}),
    })));
  }
  if (path === "/api/v1/admin/logistics/drivers" && method === "POST") {
    const name = s(b["name"]).trim();
    const phone = s(b["phone"]).trim();
    const email = s(b["email"]).trim().toLowerCase();
    const password = s(b["password"]);
    if (name.length < 2 || phone.length < 6) return ctx.done(err(400, "INVALID_INPUT", "Nom et téléphone requis"));
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return ctx.done(err(400, "INVALID_INPUT", "Adresse e-mail invalide"));
    if (password.length < 8 || password.length > 200) return ctx.done(err(400, "INVALID_INPUT", "Mot de passe : 8 caractères minimum"));
    if (ctx.findUserByEmail(email)) return ctx.done(err(409, "CONFLICT", "Cette adresse e-mail est déjà utilisée"));
    const zoneIds = strArr(b["zoneIds"]);
    const account = ctx.createDriverAccount(email, password, name);
    const driver = D.registerDriver({
      name, phone, vehicle: asVehicle(b["vehicle"]),
      ...(num(b["capacity"]) !== undefined ? { capacity: num(b["capacity"])! } : {}),
      ...(zoneIds.length ? { zoneIds } : {}),
    });
    const linked = D.linkAccount(driver.id, account.id);
    if (!linked.ok) return ctx.done(fromDelivery(linked));
    const verified = D.decideDriver(driver.id, "VERIFIED", u.id);
    if (!verified.ok) return ctx.done(fromDelivery(verified));
    const available = D.setAvailability(driver.id, "AVAILABLE");
    if (!available.ok) return ctx.done(fromDelivery(available));
    return ctx.done(json(201, verified.value));
  }
  m = /^\/api\/v1\/admin\/logistics\/drivers\/([^/]+)$/.exec(path);
  if (m && method === "GET") {
    const d = D.getDriver(decodeURIComponent(m[1]!));
    return ctx.done(d ? json(200, d) : err(404, "UNKNOWN", "Livreur inconnu"));
  }
  m = /^\/api\/v1\/admin\/logistics\/drivers\/([^/]+)\/decision$/.exec(path);
  if (m && method === "POST") {
    const decision = s(b["decision"]) === "VERIFIED" ? "VERIFIED" : s(b["decision"]) === "REJECTED" ? "REJECTED" : null;
    if (!decision) return ctx.done(err(400, "INVALID_INPUT", "Décision invalide (VERIFIED ou REJECTED)"));
    const driverId = decodeURIComponent(m[1]!);
    if (decision === "REJECTED") {
      const unlinked = D.unlinkAccount(driverId);
      if (!unlinked.ok) return ctx.done(fromDelivery(unlinked));
    }
    return ctx.done(fromDelivery(D.decideDriver(driverId, decision, u.id)));
  }
  m = /^\/api\/v1\/admin\/logistics\/drivers\/([^/]+)\/account$/.exec(path);
  if (m && method === "POST") {
    const driverId = decodeURIComponent(m[1]!);
    const rawId = b["accountId"];
    const rawEmail = b["accountEmail"];
    if (rawId === null || rawEmail === null || Object.keys(b).length === 0) return ctx.done(fromDelivery(D.unlinkAccount(driverId)));
    const email = s(rawEmail).trim().toLowerCase();
    const id = s(rawId).trim();
    if (!email && !id) return ctx.done(err(400, "INVALID_INPUT", "E-mail ou identifiant de compte requis (ou null pour délier)"));
    const account = email ? ctx.findUserByEmail(email) : ctx.findUser(id);
    if (!account) return ctx.done(err(400, "INVALID_INPUT", "Compte livreur introuvable"));
    if (account.role !== "DRIVER") return ctx.done(err(400, "INVALID_INPUT", "Ce compte n'est pas un compte livreur"));
    return ctx.done(fromDelivery(D.reassignAccount(account.id, driverId)));
  }
  m = /^\/api\/v1\/admin\/logistics\/drivers\/([^/]+)\/availability$/.exec(path);
  if (m && method === "POST") {
    const status = s(b["status"]) === "SUSPENDED" ? "SUSPENDED" : s(b["status"]) === "AVAILABLE" ? "AVAILABLE" : s(b["status"]) === "UNAVAILABLE" ? "UNAVAILABLE" : null;
    if (!status) return ctx.done(err(400, "INVALID_INPUT", "Statut invalide"));
    return ctx.done(fromDelivery(D.setAvailability(decodeURIComponent(m[1]!), status)));
  }

  // Colis
  if (path === "/api/v1/admin/logistics/parcels" && method === "GET") {
    const state = q["state"] as never;
    return ctx.done(json(200, D.listParcels({
      ...(state ? { state } : {}), ...(q["storeId"] ? { storeId: q["storeId"] } : {}),
      ...(q["sellerOrderId"] ? { sellerOrderId: q["sellerOrderId"] } : {}), ...(q["missionId"] ? { missionId: q["missionId"] } : {}),
    })));
  }
  if (path === "/api/v1/admin/logistics/parcels" && method === "POST") {
    const weight = num(b["weightGrams"]);
    return ctx.done(fromDelivery(D.registerParcel({
      orderId: s(b["orderId"]), sellerOrderId: s(b["sellerOrderId"]), storeId: s(b["storeId"]), storeName: s(b["storeName"]),
      pickup: asLocation(b["pickup"]), destination: asLocation(b["destination"]),
      ...(typeof b["description"] === "string" ? { description: b["description"] } : {}),
      ...(weight !== undefined ? { weightGrams: weight } : {}),
      ...(typeof b["instructions"] === "string" ? { instructions: b["instructions"] } : {}),
    }), 201));
  }
  m = /^\/api\/v1\/admin\/logistics\/parcels\/([^/]+)$/.exec(path);
  if (m && method === "GET") {
    const p = D.getParcel(decodeURIComponent(m[1]!));
    return ctx.done(p ? json(200, p) : err(404, "UNKNOWN", "Colis inconnu"));
  }

  // Missions
  if (path === "/api/v1/admin/logistics/missions" && method === "GET") {
    const state = q["state"] as never;
    return ctx.done(json(200, D.listMissions({
      ...(state ? { state } : {}), ...(q["driverId"] ? { driverId: q["driverId"] } : {}),
      ...(q["type"] ? { type: asMissionType(q["type"]) } : {}), ...(q["active"] === "1" ? { activeOnly: true } : {}),
    })));
  }
  if (path === "/api/v1/admin/logistics/missions" && method === "POST") {
    const parcelIds = strArr(b["parcelIds"]);
    const dueAt = num(b["dueAt"]);
    const priority = num(b["priority"]);
    const r = D.createMission({
      type: asMissionType(b["type"]), parcelIds, pickup: asLocation(b["pickup"]), destination: asLocation(b["destination"]),
      ...(typeof b["zone"] === "string" ? { zone: b["zone"] } : {}),
      ...(priority === 0 || priority === 1 || priority === 2 ? { priority } : {}),
      ...(dueAt !== undefined ? { dueAt } : {}),
    });
    if (!r.ok) return ctx.done(fromDelivery(r));
    // Le code de remise est destiné au destinataire : il est renvoyé au dispatch, jamais stocké en clair.
    return ctx.done(json(201, { mission: r.value.mission, deliveryCode: r.value.deliveryCode }));
  }
  m = /^\/api\/v1\/admin\/logistics\/missions\/([^/]+)$/.exec(path);
  if (m && method === "GET") {
    const mission = D.getMission(decodeURIComponent(m[1]!));
    return ctx.done(mission ? json(200, mission) : err(404, "UNKNOWN", "Mission inconnue"));
  }
  m = /^\/api\/v1\/admin\/logistics\/missions\/([^/]+)\/assign$/.exec(path);
  if (m && method === "POST") {
    const r = D.assign(decodeURIComponent(m[1]!), s(b["driverId"]));
    if (r.ok) await ctx.sync(r.value.id);
    return ctx.done(fromDelivery(r));
  }
  m = /^\/api\/v1\/admin\/logistics\/missions\/([^/]+)\/reassign$/.exec(path);
  if (m && method === "POST") {
    const r = D.reassign(decodeURIComponent(m[1]!), s(b["driverId"]));
    return ctx.done(fromDelivery(r));
  }
  m = /^\/api\/v1\/admin\/logistics\/missions\/([^/]+)\/cancel$/.exec(path);
  if (m && method === "POST") {
    const r = D.cancel(decodeURIComponent(m[1]!), "OPERATOR", s(b["reason"]));
    if (r.ok) await ctx.sync(r.value.id);
    return ctx.done(fromDelivery(r));
  }

  return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
}

async function driverRoutes(req: RequestInfo, ctx: DeliveryCtx): Promise<ApiResponse> {
  const { method, path } = req;
  const u = ctx.user;
  if (!u) return ctx.done(err(401, "UNAUTHENTICATED", "Connexion requise"));
  if (u.role !== "DRIVER") return ctx.done(err(403, "FORBIDDEN", "Ce compte n'a pas accès à l'espace livreur"));
  const driver = ctx.delivery.driverByAccount(u.id);
  if (!driver) return ctx.done(err(403, "FORBIDDEN", "Ce compte n'est pas associé à un livreur"));
  if (!driver.active || driver.verification !== "VERIFIED") return ctx.done(err(403, "FORBIDDEN", "Compte livreur non vérifié"));
  const D = ctx.delivery;
  const b = ctx.body;

  if (path === "/api/v1/driver/me" && method === "GET") {
    return ctx.done(json(200, { driver, missions: D.missionsForDriver(driver.id) }));
  }
  if (path === "/api/v1/driver/missions" && method === "GET") return ctx.done(json(200, D.missionsForDriver(driver.id)));
  if (path === "/api/v1/driver/incidents" && method === "GET") {
    const mine = new Set(D.missionsForDriver(driver.id).map((x) => x.id));
    return ctx.done(json(200, D.listIncidents().filter((i) => mine.has(i.missionId))));
  }
  if (path === "/api/v1/driver/availability" && method === "POST") {
    const status = s(b["status"]) === "AVAILABLE" ? "AVAILABLE" : s(b["status"]) === "UNAVAILABLE" ? "UNAVAILABLE" : null;
    if (!status) return ctx.done(err(400, "INVALID_INPUT", "Statut invalide"));
    return ctx.done(fromDelivery(D.setAvailability(driver.id, status)));
  }

  let m = /^\/api\/v1\/driver\/missions\/([^/]+)$/.exec(path);
  if (m && method === "GET") {
    const mission = D.getMission(decodeURIComponent(m[1]!));
    if (!mission || mission.driverId !== driver.id) return ctx.done(err(404, "UNKNOWN", "Mission introuvable"));
    const parcels = mission.parcelIds.flatMap((id) => { const p = D.getParcel(id); return p ? [p] : []; });
    return ctx.done(json(200, { mission, parcels }));
  }
  const missionId = (re: RegExp): string | null => { const mm = re.exec(path); return mm ? decodeURIComponent(mm[1]!) : null; };
  let id: string | null;
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/accept$/)) && method === "POST") return ctx.done(await mutate(ctx, () => D.accept(id!, driver.id)));
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/reject$/)) && method === "POST") return ctx.done(await mutate(ctx, () => D.reject(id!, driver.id, s(b["reason"]))));
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/arrive$/)) && method === "POST") return ctx.done(await mutate(ctx, () => D.arriveAtPickup(id!, driver.id)));
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/pickup$/)) && method === "POST") {
    const missing = strArr(b["missingParcelIds"]);
    const scanned = strArr(b["scannedParcelIds"]);
    return ctx.done(await mutate(ctx, () => D.confirmPickup(id!, driver.id, {
      scannedParcelIds: scanned, ...(missing.length ? { missingParcelIds: missing } : {}),
    })));
  }
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/depart$/)) && method === "POST") return ctx.done(await mutate(ctx, () => D.departForDelivery(id!, driver.id)));
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/complete$/)) && method === "POST") {
    const reference = s(b["code"]) || s(b["reference"]);
    return ctx.done(await mutate(ctx, () => D.complete(id!, driver.id, { type: "DELIVERY_CODE", reference, at: ctx.now(), capturedBy: driver.id })));
  }
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/fail$/)) && method === "POST") {
    const reason = asReason(b["reason"]);
    return ctx.done(await mutate(ctx, () => D.failDelivery(id!, driver.id, reason, s(b["note"]))));
  }
  if ((id = missionId(/^\/api\/v1\/driver\/missions\/([^/]+)\/incidents$/)) && method === "POST") {
    const parcelId = s(b["parcelId"]) || null;
    return ctx.done(fromDelivery(D.reportIncident(id!, driver.id, asIncidentKind(b["kind"]), s(b["note"]), parcelId), 201));
  }

  return ctx.done(err(404, "NOT_FOUND", "Route inconnue"));
}

/** Exécute une mutation de mission puis rejoue l'état sur les commandes vendeur (pont). */
async function mutate(ctx: DeliveryCtx, run: () => DeliveryResult<{ id: string }>): Promise<ApiResponse> {
  const r = run();
  if (r.ok) await ctx.sync(r.value.id);
  return fromDelivery(r);
}
