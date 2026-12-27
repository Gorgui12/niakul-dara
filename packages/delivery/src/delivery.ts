import {
  codeMatches,
  defaultDeliveryCode,
  fail,
  hashCode,
  isMissionActive,
  ok,
  transitionMission,
  type DeliveryProof,
  type DeliveryProofPolicy,
  type DeliveryResult,
  type Driver,
  type DriverStatus,
  type DriverVerificationStatus,
  type FailureReason,
  type Incident,
  type IncidentKind,
  type Location,
  type Mission,
  type MissionActor,
  type MissionEvent,
  type MissionState,
  type MissionType,
  type Parcel,
  type ParcelState,
  type VehicleType,
} from "./model.js";
import type { DeliveryProofRecord, DeliverySnapshot, DeliveryStorePort } from "./persistence.js";

/**
 * Service logistique en mémoire : livreurs, colis, missions, incidents, preuves.
 *
 * Invariants appliqués ici (et non dans l'interface) :
 *  - une mission n'est jamais affectée à deux livreurs à la fois ;
 *  - un livreur suspendu ou indisponible ne peut pas être affecté ;
 *  - aucune remise n'est confirmée sans preuve valide vérifiée côté serveur ;
 *  - l'historique d'une mission et d'un incident est en ajout seul (le livreur ne réécrit pas le passé) ;
 *  - les opérations critiques sont idempotentes (rejeu sans second effet).
 *
 * Un `DeliveryStorePort` facultatif permet de persister chaque changement ; `flush()` attend les écritures
 * durables avant de répondre. Les colonnes SQL correspondantes sont dans `packages/db/migrations/004_logistics.sql`
 * et `011_delivery_persistence.sql` (rechargées par `PgDeliveryStore`).
 */

export interface DeliveryConfig {
  maxAttempts: number;
  proofPolicy: DeliveryProofPolicy;
  defaultZone: string;
  /** Délai au-delà duquel une mission non terminée est signalée en retard (null = pas d'échéance). */
  missionDueMs: number | null;
}

export const DEFAULT_DELIVERY_CONFIG: DeliveryConfig = {
  maxAttempts: 2,
  proofPolicy: "CODE_REQUIRED",
  defaultZone: "dakar",
  missionDueMs: 24 * 3_600_000,
};

export interface RegisterDriverInput {
  name: string;
  phone: string;
  vehicle?: VehicleType;
  capacity?: number;
  zoneIds?: string[];
}

export interface CreateMissionInput {
  type: MissionType;
  parcelIds: string[];
  pickup: Location;
  destination: Location;
  zone?: string;
  priority?: 0 | 1 | 2;
  dueAt?: number | null;
}

export interface RegisterParcelInput {
  orderId: string;
  sellerOrderId: string;
  storeId: string;
  storeName: string;
  pickup: Location;
  destination: Location;
  description?: string;
  weightGrams?: number | null;
  instructions?: string;
}

export interface ConfirmPickupInput {
  /** Colis effectivement scannés / comptés lors de la prise en charge. */
  scannedParcelIds: string[];
  /** Colis annoncés mais absents au point de collecte (génère un incident). */
  missingParcelIds?: string[];
}

export interface DriverFilter {
  status?: DriverStatus;
  vehicle?: VehicleType;
  zone?: string;
  accountId?: string;
}

export interface MissionFilter {
  state?: MissionState;
  driverId?: string;
  type?: MissionType;
  /** Ne renvoie que les missions non terminées. */
  activeOnly?: boolean;
}

export interface ParcelFilter {
  state?: ParcelState;
  storeId?: string;
  sellerOrderId?: string;
  missionId?: string;
}

export interface IncidentFilter {
  status?: "OPEN" | "RESOLVED";
  missionId?: string;
}

/** Événement logistique traçable : jamais modifié ni supprimé, jamais réécrit par le livreur. */
export interface LogisticsEvent {
  id: string;
  at: number;
  actor: string;
  action: string;
  subject: string;
  detail: string;
}

export interface DeliveryOverview {
  parcels: Record<ParcelState, number>;
  missions: Record<MissionState, number>;
  drivers: Record<DriverStatus, number>;
  driversTotal: number;
  incidentsOpen: number;
  overdueMissions: number;
  generatedAt: number;
}

const zeroParcels = (): Record<ParcelState, number> => ({
  PENDING: 0, READY_FOR_PICKUP: 0, ASSIGNED: 0, PICKED_UP: 0, IN_TRANSIT: 0, OUT_FOR_DELIVERY: 0,
  DELIVERED: 0, DELIVERY_FAILED: 0, RETURNING: 0, RETURNED: 0, CANCELLED: 0,
});
const zeroMissions = (): Record<MissionState, number> => ({
  UNASSIGNED: 0, ASSIGNED: 0, ACCEPTED: 0, AT_PICKUP: 0, COLLECTED: 0, OUT_FOR_DELIVERY: 0,
  FAILED: 0, COMPLETED: 0, CANCELLED: 0,
});
const zeroDrivers = (): Record<DriverStatus, number> => ({ AVAILABLE: 0, UNAVAILABLE: 0, ON_MISSION: 0, SUSPENDED: 0 });

const validLocation = (l: Location): boolean =>
  l.label.trim().length > 0 && l.city.trim().length > 0 && l.line.trim().length > 0 && l.contactName.trim().length > 0 && l.phone.trim().length > 0;

/** États d'un colis effectivement pris en charge par le livreur (il l'a sur lui). */
const COLLECTED_STATES: readonly ParcelState[] = ["PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"];
const isCollected = (s: ParcelState): boolean => COLLECTED_STATES.includes(s);

export class DeliveryService {
  private readonly drivers = new Map<string, Driver>();
  private readonly byAccount = new Map<string, string>();
  private readonly parcels = new Map<string, Parcel>();
  private readonly missions = new Map<string, Mission>();
  private readonly incidents = new Map<string, Incident>();
  private readonly eventLog: LogisticsEvent[] = [];
  private readonly proofs: DeliveryProofRecord[] = [];
  private readonly pendingWrites: Promise<void>[] = [];
  private readonly writeFailures: unknown[] = [];
  private seq = 0;
  private readonly maxAttempts: number;
  private readonly policy: DeliveryProofPolicy;
  private readonly defaultZone: string;
  private readonly missionDueMs: number | null;
  private readonly generateCode: () => string;

  constructor(
    private readonly now: () => number,
    cfg: DeliveryConfig = DEFAULT_DELIVERY_CONFIG,
    generateCode: () => string = defaultDeliveryCode,
    private readonly store?: DeliveryStorePort,
  ) {
    this.maxAttempts = cfg.maxAttempts;
    this.policy = cfg.proofPolicy;
    this.defaultZone = cfg.defaultZone;
    this.missionDueMs = cfg.missionDueMs;
    this.generateCode = generateCode;
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  private background<T>(p: Promise<T>): void {
    this.pendingWrites.push(p.then(() => undefined, (error) => { this.writeFailures.push(error); }));
  }

  /** Attend les écritures durables en cours ; lève la première erreur de persistance. */
  async flush(): Promise<void> {
    await Promise.all(this.pendingWrites.splice(0));
    if (this.writeFailures.length > 0) throw this.writeFailures.splice(0)[0];
  }

  private snapshot(): DeliverySnapshot {
    return {
      seq: this.seq,
      drivers: [...this.drivers.values()],
      parcels: [...this.parcels.values()],
      missions: [...this.missions.values()],
      incidents: [...this.incidents.values()],
      events: [...this.eventLog],
      proofs: [...this.proofs],
    };
  }

  private persist(): void {
    if (!this.store) return;
    this.background(this.store.save(this.snapshot()));
  }

  /** Recharge l'état durable au démarrage (idempotent). */
  async hydrate(): Promise<void> {
    if (!this.store) return;
    const s = await this.store.load();
    this.drivers.clear(); this.byAccount.clear(); this.parcels.clear();
    this.missions.clear(); this.incidents.clear(); this.eventLog.length = 0; this.proofs.length = 0;
    for (const d of s.drivers) { this.drivers.set(d.id, d); if (d.accountId) this.byAccount.set(d.accountId, d.id); }
    for (const p of s.parcels) this.parcels.set(p.id, p);
    for (const m of s.missions) this.missions.set(m.id, m);
    for (const i of s.incidents) this.incidents.set(i.id, i);
    this.eventLog.push(...s.events);
    this.proofs.push(...s.proofs);
    let max = s.seq;
    for (const id of [...this.drivers.keys(), ...this.parcels.keys(), ...this.missions.keys(), ...this.incidents.keys(), ...this.eventLog.map((e) => e.id), ...this.proofs.map((p) => p.id)]) {
      const n = Number(/_(\d+)$/.exec(id)?.[1] ?? 0);
      if (Number.isFinite(n) && n > max) max = n;
    }
    this.seq = max;
  }

  private log(actor: string, action: string, subject: string, detail = ""): void {
    this.eventLog.push({ id: this.nextId("evt"), at: this.now(), actor, action, subject, detail });
    this.persist();
  }

  events(): readonly LogisticsEvent[] {
    return this.eventLog;
  }

  listProofs(): readonly DeliveryProofRecord[] {
    return this.proofs;
  }

  // ───────────────────────────── livreurs ─────────────────────────────

  registerDriver(input: RegisterDriverInput): Driver {
    const at = this.now();
    const driver: Driver = {
      id: this.nextId("drv"),
      accountId: null,
      name: input.name.trim(),
      phone: input.phone.trim(),
      status: "UNAVAILABLE",
      active: true,
      vehicle: input.vehicle ?? "MOTO",
      capacity: input.capacity ?? 10,
      zoneIds: input.zoneIds ?? [this.defaultZone],
      verification: "PENDING",
      documents: [],
      createdAt: at,
      updatedAt: at,
    };
    this.drivers.set(driver.id, driver);
    this.log("system", "DRIVER_REGISTERED", driver.id, driver.name);
    return driver;
  }

  getDriver(id: string): Driver | undefined {
    return this.drivers.get(id);
  }

  driverByAccount(accountId: string): Driver | undefined {
    const id = this.byAccount.get(accountId);
    return id ? this.drivers.get(id) : undefined;
  }

  listDrivers(f: DriverFilter = {}): Driver[] {
    return [...this.drivers.values()].filter((d) =>
      (f.status === undefined || d.status === f.status) &&
      (f.vehicle === undefined || d.vehicle === f.vehicle) &&
      (f.zone === undefined || d.zoneIds.includes(f.zone)) &&
      (f.accountId === undefined || d.accountId === f.accountId),
    );
  }

  linkAccount(driverId: string, accountId: string): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    const id = accountId.trim();
    if (!id) return fail("INVALID_INPUT", "Identifiant de compte requis");
    if (d.status === "ON_MISSION" && d.accountId !== id) return fail("INVALID_STATE", "Livreur en mission : changement de compte impossible");
    const existing = this.byAccount.get(id);
    if (existing && existing !== driverId) return fail("INVALID_INPUT", "Ce compte est déjà lié à un autre livreur");
    if (d.accountId && d.accountId !== id) this.byAccount.delete(d.accountId);
    d.accountId = id;
    d.updatedAt = this.now();
    this.byAccount.set(id, driverId);
    this.log("system", "DRIVER_ACCOUNT_LINKED", driverId, id);
    return ok(d);
  }

  /** Retire l'accès d'un compte à une fiche livreur (révocation, départ, erreur de rattachement). */
  unlinkAccount(driverId: string): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    if (d.status === "ON_MISSION") return fail("INVALID_STATE", "Livreur en mission : déliaison impossible");
    const previous = d.accountId;
    if (previous) {
      this.byAccount.delete(previous);
      d.accountId = null;
      d.updatedAt = this.now();
      this.log("system", "DRIVER_ACCOUNT_UNLINKED", driverId, previous);
    }
    return ok(d);
  }

  /** Rattache (ou réaffecte) un compte à une fiche, en déliant proprement l'ancienne fiche le cas échéant. */
  reassignAccount(accountId: string, toDriverId: string): DeliveryResult<Driver> {
    const id = accountId.trim();
    if (!id) return fail("INVALID_INPUT", "Identifiant de compte requis");
    const target = this.drivers.get(toDriverId);
    if (!target) return fail("UNKNOWN", "Livreur inconnu");
    if (target.accountId === id) return ok(target);
    const previous = this.byAccount.get(id);
    if (previous && previous !== toDriverId) {
      const unlinked = this.unlinkAccount(previous);
      if (!unlinked.ok) return unlinked;
    }
    return this.linkAccount(toDriverId, id);
  }

  addDocument(driverId: string, kind: string, reference: string): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    if (!kind.trim() || !reference.trim()) return fail("INVALID_INPUT", "Type et référence du document requis");
    d.documents.push({ kind: kind.trim(), reference: reference.trim(), at: this.now() });
    d.updatedAt = this.now();
    // Téléverser un document ne rend jamais « vérifié » : la décision revient à un humain.
    this.log("system", "DRIVER_DOCUMENT_ADDED", driverId, kind);
    return ok(d);
  }

  decideDriver(driverId: string, decision: "VERIFIED" | "REJECTED", by: string): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    d.verification = decision;
    d.updatedAt = this.now();
    this.log(by, `DRIVER_${decision}`, driverId, by);
    return ok(d);
  }

  setAvailability(driverId: string, status: Exclude<DriverStatus, "ON_MISSION">): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    if (status === "SUSPENDED" && d.status === "ON_MISSION") return fail("INVALID_STATE", "Livreur en mission : impossible de suspendre maintenant");
    d.status = status;
    d.updatedAt = this.now();
    this.log(driverId, "DRIVER_AVAILABILITY", driverId, status);
    return ok(d);
  }

  private requireAssignable(driverId: string, parcelCount: number): DeliveryResult<Driver> {
    const d = this.drivers.get(driverId);
    if (!d) return fail("UNKNOWN", "Livreur inconnu");
    if (!d.active) return fail("DRIVER_UNAVAILABLE", "Livreur désactivé");
    if (d.status === "SUSPENDED") return fail("DRIVER_SUSPENDED", "Livreur suspendu");
    if (d.status === "ON_MISSION") return fail("DRIVER_UNAVAILABLE", "Livreur déjà en mission");
    if (d.verification !== "VERIFIED") return fail("DRIVER_UNAVAILABLE", "Livreur non vérifié");
    if (parcelCount > d.capacity) return fail("CAPACITY_EXCEEDED", `Capacité dépassée (${parcelCount} > ${d.capacity})`);
    return ok(d);
  }

  // ───────────────────────────── colis ─────────────────────────────

  registerParcel(input: RegisterParcelInput): DeliveryResult<Parcel> {
    if (!input.orderId || !input.sellerOrderId) return fail("INVALID_INPUT", "Commande et sous-commande requises");
    if (!validLocation(input.pickup) || !validLocation(input.destination)) return fail("INVALID_INPUT", "Adresse de collecte ou de destination incomplète");
    const at = this.now();
    const parcel: Parcel = {
      id: this.nextId("col"),
      reference: `ND-${String(this.parcels.size + 1).padStart(5, "0")}`,
      orderId: input.orderId,
      sellerOrderId: input.sellerOrderId,
      storeId: input.storeId,
      storeName: input.storeName,
      pickup: input.pickup,
      destination: input.destination,
      state: "READY_FOR_PICKUP",
      missionId: null,
      description: input.description ?? "",
      weightGrams: input.weightGrams ?? null,
      instructions: input.instructions ?? "",
      createdAt: at,
      updatedAt: at,
    };
    this.parcels.set(parcel.id, parcel);
    this.log("system", "PARCEL_REGISTERED", parcel.id, parcel.reference);
    return ok(parcel);
  }

  getParcel(id: string): Parcel | undefined {
    return this.parcels.get(id);
  }

  listParcels(f: ParcelFilter = {}): Parcel[] {
    return [...this.parcels.values()].filter((p) =>
      (f.state === undefined || p.state === f.state) &&
      (f.storeId === undefined || p.storeId === f.storeId) &&
      (f.sellerOrderId === undefined || p.sellerOrderId === f.sellerOrderId) &&
      (f.missionId === undefined || p.missionId === f.missionId),
    );
  }

  // ───────────────────────────── missions ─────────────────────────────

  createMission(input: CreateMissionInput): DeliveryResult<{ mission: Mission; deliveryCode: string }> {
    if (!validLocation(input.pickup) || !validLocation(input.destination)) return fail("INVALID_INPUT", "Adresse de collecte ou de destination incomplète");
    const parcelIds = [...new Set(input.parcelIds)];
    if (parcelIds.length === 0) return fail("INVALID_INPUT", "Aucun colis dans la mission");
    const parcels: Parcel[] = [];
    for (const id of parcelIds) {
      const p = this.parcels.get(id);
      if (!p) return fail("UNKNOWN", `Colis inconnu : ${id}`);
      if (p.missionId) return fail("INVALID_STATE", `Colis ${p.reference} déjà rattaché à une mission`);
      if (p.state !== "READY_FOR_PICKUP") return fail("INVALID_STATE", `Colis ${p.reference} non prêt (${p.state})`);
      parcels.push(p);
    }
    const at = this.now();
    const id = this.nextId("mis");
    const code = this.generateCode();
    const mission: Mission = {
      id,
      reference: `M-${String(this.missions.size + 1).padStart(5, "0")}`,
      type: input.type,
      state: "UNASSIGNED",
      driverId: null,
      parcelIds,
      pickup: input.pickup,
      destination: input.destination,
      zone: input.zone ?? this.defaultZone,
      priority: input.priority ?? 0,
      createdAt: at,
      dueAt: input.dueAt ?? (this.missionDueMs === null ? null : at + this.missionDueMs),
      assignedAt: null,
      acceptedAt: null,
      collectedAt: null,
      completedAt: null,
      attempts: 0,
      // Empreinte liée à l'identifiant de la mission (jamais au colis ni au destinataire) : le code en clair n'est pas conservé.
      deliveryCodeHash: hashCode(id, code),
      history: [{ at, actor: "SYSTEM", event: "CREATE", from: null, to: "UNASSIGNED", note: `${parcelIds.length} colis` }],
    };
    for (const p of parcels) {
      p.missionId = mission.id;
      p.updatedAt = at;
    }
    this.missions.set(mission.id, mission);
    this.log("system", "MISSION_CREATED", mission.id, `${mission.reference} (${parcelIds.length} colis)`);
    return ok({ mission, deliveryCode: code });
  }

  getMission(id: string): Mission | undefined {
    return this.missions.get(id);
  }

  listMissions(f: MissionFilter = {}): Mission[] {
    return [...this.missions.values()]
      .filter((m) =>
        (f.state === undefined || m.state === f.state) &&
        (f.driverId === undefined || m.driverId === f.driverId) &&
        (f.type === undefined || m.type === f.type) &&
        (!f.activeOnly || isMissionActive(m.state)),
      )
      .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
  }

  unassignedMissions(): Mission[] {
    return this.listMissions({ state: "UNASSIGNED" });
  }

  missionsForDriver(driverId: string): Mission[] {
    const all = this.listMissions({ driverId });
    const active = all.filter((m) => isMissionActive(m.state));
    // Historique récent : le livreur revoit ses dernières missions closes (les plus récentes d'abord), borné
    // pour que la liste reste utile sans croître indéfiniment.
    const finished = all
      .filter((m) => !isMissionActive(m.state))
      .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))
      .slice(0, 20);
    return [...active, ...finished];
  }

  private applyEvent(mission: Mission, event: MissionEvent, actor: MissionActor, note: string): DeliveryResult<Mission> {
    const t = transitionMission(mission.state, event, actor);
    if (!t.ok) return fail(t.code, t.message);
    const from = mission.state;
    mission.state = t.to;
    mission.history.push({ at: this.now(), actor, event, from, to: t.to, note });
    this.log(actor, event, mission.id, note);
    return ok(mission);
  }

  assign(missionId: string, driverId: string, actor: MissionActor = "OPERATOR"): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.state === "ASSIGNED" && m.driverId === driverId) return ok(m); // idempotent
    if (m.state !== "UNASSIGNED") return fail("INVALID_STATE", `Mission ${m.state} : affectation impossible`);
    const check = this.requireAssignable(driverId, m.parcelIds.length);
    if (!check.ok) return check;
    const r = this.applyEvent(m, "ASSIGN", actor, `livreur ${driverId}`);
    if (!r.ok) return r;
    m.driverId = driverId;
    m.assignedAt = this.now();
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (p && p.state === "READY_FOR_PICKUP") { p.state = "ASSIGNED"; p.updatedAt = this.now(); }
    }
    return ok(m);
  }

  reassign(missionId: string, toDriverId: string, actor: MissionActor = "OPERATOR"): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (!isMissionActive(m.state)) return fail("INVALID_STATE", "Mission terminée");
    if (m.state === "UNASSIGNED" || m.state === "ASSIGNED") {
      const check = this.requireAssignable(toDriverId, m.parcelIds.length);
      if (!check.ok) return check;
      const previous = m.driverId;
      if (previous && previous !== toDriverId) this.releaseDriver(previous);
      if (m.state === "UNASSIGNED") {
        const r = this.applyEvent(m, "ASSIGN", actor, `réaffectation → ${toDriverId}`);
        if (!r.ok) return r;
      } else {
        m.history.push({ at: this.now(), actor, event: "ASSIGN", from: "ASSIGNED", to: "ASSIGNED", note: `réaffectation ${previous ?? "-"} → ${toDriverId}` });
        this.log(actor, "REASSIGN", m.id, `${previous ?? "-"} → ${toDriverId}`);
      }
      m.driverId = toDriverId;
      m.assignedAt = this.now();
      return ok(m);
    }
    return fail("INVALID_STATE", `Mission déjà ${m.state} : la réaffectation n'est possible qu'avant l'acceptation`);
  }

  accept(missionId: string, driverId: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    if (m.state === "ACCEPTED") return ok(m);
    const r = this.applyEvent(m, "ACCEPT", "DRIVER", "acceptée");
    if (!r.ok) return r;
    m.acceptedAt = this.now();
    this.setDriverStatus(driverId, "ON_MISSION");
    return ok(m);
  }

  reject(missionId: string, driverId: string, reason: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    if (!reason.trim()) return fail("INVALID_INPUT", "Motif de refus requis");
    const r = this.applyEvent(m, "REJECT", "DRIVER", reason.trim());
    if (!r.ok) return r;
    m.driverId = null;
    m.assignedAt = null;
    this.releaseDriver(driverId);
    return ok(m);
  }

  arriveAtPickup(missionId: string, driverId: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    return this.applyEvent(m, "ARRIVE_PICKUP", "DRIVER", "arrivé au point de collecte");
  }

  confirmPickup(missionId: string, driverId: string, input: ConfirmPickupInput): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    if (m.state === "COLLECTED") return ok(m);
    const scanned = new Set(input.scannedParcelIds);
    const missing = input.missingParcelIds ?? [];
    const at = this.now();
    const r = this.applyEvent(m, "CONFIRM_PICKUP", "DRIVER", `${scanned.size} colis collecté(s), ${missing.length} manquant(s)`);
    if (!r.ok) return r;
    m.collectedAt = at;
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (!p) continue;
      if (scanned.has(id)) { p.state = "PICKED_UP"; p.updatedAt = at; }
    }
    for (const id of missing) {
      if (!m.parcelIds.includes(id)) continue;
      this.openIncident({ missionId, parcelId: id, kind: "PARCEL_MISSING", reason: "MISSING_PARCEL", note: "Colis absent au point de collecte", reportedBy: driverId });
    }
    return ok(m);
  }

  departForDelivery(missionId: string, driverId: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    const r = this.applyEvent(m, "DEPART", "DRIVER", "départ en livraison");
    if (!r.ok) return r;
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (p && p.state === "PICKED_UP") { p.state = "OUT_FOR_DELIVERY"; p.updatedAt = this.now(); }
    }
    return ok(m);
  }

  complete(missionId: string, driverId: string, proof: DeliveryProof): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.state === "COMPLETED") return ok(m); // idempotent
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    if (this.policy === "CODE_REQUIRED") {
      if (proof.type !== "DELIVERY_CODE" || !proof.reference.trim()) return fail("PROOF_MISSING", "Code de remise requis");
      if (!codeMatches(m.id, m.deliveryCodeHash, proof.reference)) return fail("DELIVERY_CODE_INVALID", "Code de remise invalide");
    } else if (!proof.reference.trim()) {
      return fail("PROOF_MISSING", "Preuve de remise requise");
    }
    const at = this.now();
    const r = this.applyEvent(m, "DELIVER", "DRIVER", `preuve ${proof.type}`);
    if (!r.ok) return r;
    m.completedAt = at;
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (p && isCollected(p.state)) { p.state = "DELIVERED"; p.updatedAt = at; }
    }
    this.releaseDriver(driverId);
    this.proofs.push({ id: this.nextId("prf"), missionId: m.id, ...proof });
    this.log(driverId, "DELIVERY_PROOF", m.id, `${proof.type}:${proof.reference}`);
    return ok(m);
  }

  failDelivery(missionId: string, driverId: string, reason: FailureReason, note: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.state === "FAILED" || m.state === "COMPLETED" || m.state === "CANCELLED") return fail("INVALID_STATE", `Mission ${m.state}`);
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    const at = this.now();
    const r = this.applyEvent(m, "FAIL", "DRIVER", `${reason}: ${note}`);
    if (!r.ok) return r;
    m.attempts += 1;
    this.openIncident({ missionId, parcelId: null, kind: "DELIVERY_FAILED", reason, note, reportedBy: driverId });
    const terminal = m.attempts >= this.maxAttempts;
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (p && isCollected(p.state)) { p.state = terminal ? "RETURNING" : "DELIVERY_FAILED"; p.updatedAt = at; }
    }
    if (terminal) {
      this.releaseDriver(driverId);
    } else {
      // Nouvelle tentative possible : la mission repart en livraison après replanification.
      const back = this.applyEvent(m, "RESCHEDULE", "SYSTEM", `nouvelle tentative (${m.attempts}/${this.maxAttempts})`);
      if (!back.ok) return back;
    }
    return ok(m);
  }

  cancel(missionId: string, actor: MissionActor, reason: string): DeliveryResult<Mission> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (!reason.trim()) return fail("INVALID_INPUT", "Motif d'annulation requis");
    const previous = m.driverId;
    const r = this.applyEvent(m, "CANCEL", actor, reason.trim());
    if (!r.ok) return r;
    m.driverId = null;
    if (previous) this.releaseDriver(previous);
    for (const id of m.parcelIds) {
      const p = this.parcels.get(id);
      if (!p) continue;
      p.missionId = null;
      if (p.state === "RETURNING" || p.state === "DELIVERED" || p.state === "RETURNED") continue;
      if (p.state === "PICKED_UP" || p.state === "OUT_FOR_DELIVERY") p.state = "RETURNING";
      else p.state = "READY_FOR_PICKUP";
      p.updatedAt = this.now();
    }
    return ok(m);
  }

  // ───────────────────────────── incidents ─────────────────────────────

  openIncident(input: { missionId: string; parcelId: string | null; kind: IncidentKind; reason: FailureReason | null; note: string; reportedBy: string }): Incident {
    const incident: Incident = {
      id: this.nextId("inc"),
      missionId: input.missionId,
      parcelId: input.parcelId,
      kind: input.kind,
      reason: input.reason,
      note: input.note,
      status: "OPEN",
      reportedBy: input.reportedBy,
      at: this.now(),
      resolution: null,
    };
    this.incidents.set(incident.id, incident);
    this.log(input.reportedBy, "INCIDENT_OPENED", incident.id, `${input.kind} ${input.missionId}`);
    return incident;
  }

  reportIncident(missionId: string, driverId: string, kind: IncidentKind, note: string, parcelId: string | null = null): DeliveryResult<Incident> {
    const m = this.missions.get(missionId);
    if (!m) return fail("UNKNOWN", "Mission inconnue");
    if (m.driverId !== driverId) return fail("NOT_ASSIGNEE", "Cette mission ne vous est pas attribuée");
    if (!note.trim()) return fail("INVALID_INPUT", "Description de l'incident requise");
    return ok(this.openIncident({ missionId, parcelId, kind, reason: null, note: note.trim(), reportedBy: driverId }));
  }

  resolveIncident(incidentId: string, by: string, note: string): DeliveryResult<Incident> {
    const inc = this.incidents.get(incidentId);
    if (!inc) return fail("UNKNOWN", "Incident inconnu");
    if (inc.status === "RESOLVED") return ok(inc);
    if (!note.trim()) return fail("INVALID_INPUT", "Note de résolution requise");
    inc.status = "RESOLVED";
    inc.resolution = { by, note: note.trim(), at: this.now() };
    this.log(by, "INCIDENT_RESOLVED", incidentId, note.trim());
    return ok(inc);
  }

  listIncidents(f: IncidentFilter = {}): Incident[] {
    return [...this.incidents.values()]
      .filter((i) => (f.status === undefined || i.status === f.status) && (f.missionId === undefined || i.missionId === f.missionId))
      .sort((a, b) => b.at - a.at);
  }

  // ───────────────────────────── tableau de bord ─────────────────────────────

  overview(): DeliveryOverview {
    const parcels = zeroParcels();
    for (const p of this.parcels.values()) parcels[p.state] += 1;
    const missions = zeroMissions();
    let overdue = 0;
    const at = this.now();
    for (const m of this.missions.values()) {
      missions[m.state] += 1;
      if (m.dueAt !== null && isMissionActive(m.state) && at > m.dueAt) overdue += 1;
    }
    const drivers = zeroDrivers();
    for (const d of this.drivers.values()) drivers[d.status] += 1;
    return {
      parcels, missions, drivers,
      driversTotal: this.drivers.size,
      incidentsOpen: [...this.incidents.values()].filter((i) => i.status === "OPEN").length,
      overdueMissions: overdue,
      generatedAt: at,
    };
  }

  // ───────────────────────────── interne ─────────────────────────────

  private setDriverStatus(driverId: string, status: DriverStatus): void {
    const d = this.drivers.get(driverId);
    if (!d) return;
    d.status = status;
    d.updatedAt = this.now();
    this.persist();
  }

  private releaseDriver(driverId: string): void {
    const d = this.drivers.get(driverId);
    if (!d) return;
    // Retour à « disponible » sauf si le livreur s'était déclaré indisponible ou suspendu.
    if (d.status === "ON_MISSION") this.setDriverStatus(driverId, "AVAILABLE");
  }

  /** Rôle de vérification exposé aux tests et à la console. */
  verificationOf(driverId: string): DriverVerificationStatus | null {
    return this.drivers.get(driverId)?.verification ?? null;
  }
}
