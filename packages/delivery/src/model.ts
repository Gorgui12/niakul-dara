import { createHash, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Modèle logistique du dernier kilomètre de ÑAKUL DARA.
 *
 * Cette couche distingue explicitement des objets que le reste du système ne doit pas confondre :
 *  - le colis physique (`Parcel`) : ce qui se déplace, du point de collecte à la destination ;
 *  - la mission (`Mission`) : le travail confié à un livreur (une collecte, plusieurs remises) ;
 *  - le livreur (`Driver`) : l'acteur qui exécute la mission ;
 *  - l'incident (`Incident`) et la preuve de remise (`DeliveryProof`) : les exceptions et les preuves.
 *
 * L'état commercial de la commande vendeur reste la propriété de `@nakul/domain` : la logistique
 * produit des événements, elle ne réécrit jamais le statut commercial d'une commande.
 */

export const VEHICLE_TYPES = ["PIETON", "VELO", "MOTO", "VOITURE", "CAMIONNETTE"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

/** Disponibilité déclarée par le livreur. La déclaration ne remplace jamais un contrôle serveur. */
export const DRIVER_STATUSES = ["AVAILABLE", "UNAVAILABLE", "ON_MISSION", "SUSPENDED"] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

export type DriverVerificationStatus = "PENDING" | "VERIFIED" | "REJECTED";

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Adresse ou point logistique. Aucune donnée n'est révélée au livreur avant qu'elle soit nécessaire. */
export interface Location {
  label: string;
  city: string;
  line: string;
  contactName: string;
  phone: string;
  instructions: string;
  point: GeoPoint | null;
}

export interface DriverDocument {
  kind: string;
  reference: string;
  at: number;
}

export interface Driver {
  id: string;
  /** Compte de connexion associé (auth boutique) ; null tant que le livreur n'a pas d'accès. */
  accountId: string | null;
  name: string;
  phone: string;
  status: DriverStatus;
  active: boolean;
  vehicle: VehicleType;
  /** Nombre de colis transportables en une mission. */
  capacity: number;
  zoneIds: string[];
  verification: DriverVerificationStatus;
  documents: DriverDocument[];
  createdAt: number;
  updatedAt: number;
}

/** État physique du colis. Séparé de l'état commercial de la commande. */
export const PARCEL_STATES = [
  "PENDING",
  "READY_FOR_PICKUP",
  "ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURNING",
  "RETURNED",
  "CANCELLED",
] as const;
export type ParcelState = (typeof PARCEL_STATES)[number];

export interface Parcel {
  id: string;
  /** Référence lisible par le support (imprimée sur l'étiquette). */
  reference: string;
  orderId: string;
  sellerOrderId: string;
  storeId: string;
  storeName: string;
  pickup: Location;
  destination: Location;
  state: ParcelState;
  missionId: string | null;
  description: string;
  weightGrams: number | null;
  instructions: string;
  createdAt: number;
  updatedAt: number;
}

export const MISSION_TYPES = ["DELIVERY", "RETURN_PICKUP"] as const;
export type MissionType = (typeof MISSION_TYPES)[number];

export const MISSION_STATES = [
  "UNASSIGNED",
  "ASSIGNED",
  "ACCEPTED",
  "AT_PICKUP",
  "COLLECTED",
  "OUT_FOR_DELIVERY",
  "FAILED",
  "COMPLETED",
  "CANCELLED",
] as const;
export type MissionState = (typeof MISSION_STATES)[number];

export type MissionEvent =
  | "ASSIGN"
  | "ACCEPT"
  | "REJECT"
  | "ARRIVE_PICKUP"
  | "CONFIRM_PICKUP"
  | "DEPART"
  | "DELIVER"
  | "FAIL"
  | "RESCHEDULE"
  | "CANCEL";

export type MissionActor = "SYSTEM" | "DRIVER" | "OPERATOR";

export interface MissionHistoryEntry {
  at: number;
  actor: MissionActor;
  event: MissionEvent | "CREATE" | "INCIDENT";
  from: MissionState | null;
  to: MissionState;
  note: string;
}

export interface Mission {
  id: string;
  reference: string;
  type: MissionType;
  state: MissionState;
  driverId: string | null;
  parcelIds: string[];
  pickup: Location;
  destination: Location;
  zone: string;
  /** 0 = normal, 1 = prioritaire, 2 = urgent. */
  priority: 0 | 1 | 2;
  createdAt: number;
  dueAt: number | null;
  assignedAt: number | null;
  acceptedAt: number | null;
  collectedAt: number | null;
  completedAt: number | null;
  /** Nombre de tentatives de livraison échouées sur cette mission. */
  attempts: number;
  /** Empreinte du code de remise : le code en clair n'est jamais conservé. */
  deliveryCodeHash: string;
  history: MissionHistoryEntry[];
}

export const FAILURE_REASONS = [
  "RECIPIENT_ABSENT",
  "PHONE_UNREACHABLE",
  "ADDRESS_NOT_FOUND",
  "ADDRESS_INCORRECT",
  "REFUSED",
  "DAMAGED_PARCEL",
  "MISSING_PARCEL",
  "SECURITY_ISSUE",
  "VEHICLE_BREAKDOWN",
  "WEATHER",
  "OTHER",
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const INCIDENT_KINDS = ["DELIVERY_FAILED", "PARCEL_DAMAGED", "PARCEL_MISSING", "SAFETY", "ACCESS", "OTHER"] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

export interface Incident {
  id: string;
  missionId: string;
  parcelId: string | null;
  kind: IncidentKind;
  reason: FailureReason | null;
  note: string;
  status: "OPEN" | "RESOLVED";
  reportedBy: string;
  at: number;
  resolution: { by: string; note: string; at: number } | null;
}

export const PROOF_TYPES = ["DELIVERY_CODE", "SIGNATURE", "PHOTO", "RECIPIENT_CONFIRMATION"] as const;
export type ProofType = (typeof PROOF_TYPES)[number];

export interface DeliveryProof {
  type: ProofType;
  /** Référence de la preuve (jamais un secret). Pour un code, l'empreinte est vérifiée côté serveur. */
  reference: string;
  at: number;
  capturedBy: string;
}

/** Politique de preuve acceptée pour confirmer une remise. */
export type DeliveryProofPolicy = "CODE_REQUIRED" | "ANY_PROOF";

export type DeliveryErrorCode =
  | "UNKNOWN"
  | "NOT_ALLOWED"
  | "INVALID_STATE"
  | "INVALID_INPUT"
  | "ALREADY_ASSIGNED"
  | "NOT_ASSIGNEE"
  | "DRIVER_UNAVAILABLE"
  | "DRIVER_SUSPENDED"
  | "CAPACITY_EXCEEDED"
  | "DELIVERY_CODE_INVALID"
  | "PROOF_MISSING";

export type DeliveryResult<T> = { ok: true; value: T } | { ok: false; code: DeliveryErrorCode; message: string };

export const fail = <T>(code: DeliveryErrorCode, message: string): DeliveryResult<T> => ({ ok: false, code, message });
export const ok = <T>(value: T): DeliveryResult<T> => ({ ok: true, value });

export function hashCode(subject: string, code: string): string {
  return createHash("sha256").update(`${subject}:${code}`).digest("hex");
}

export function defaultDeliveryCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function codeMatches(subject: string, hash: string, code: string): boolean {
  const expected = Buffer.from(hash, "utf8");
  const given = Buffer.from(hashCode(subject, code), "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// ───────────────────────────── machine de mission ─────────────────────────────

interface MissionRule {
  to: MissionState;
  actors: readonly MissionActor[];
}

const MISSION_TABLE: Partial<Record<MissionState, Partial<Record<MissionEvent, MissionRule>>>> = {
  UNASSIGNED: {
    ASSIGN: { to: "ASSIGNED", actors: ["OPERATOR", "SYSTEM"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
  ASSIGNED: {
    ACCEPT: { to: "ACCEPTED", actors: ["DRIVER"] },
    REJECT: { to: "UNASSIGNED", actors: ["DRIVER"] },
    ASSIGN: { to: "ASSIGNED", actors: ["OPERATOR", "SYSTEM"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
  ACCEPTED: {
    ARRIVE_PICKUP: { to: "AT_PICKUP", actors: ["DRIVER"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
  AT_PICKUP: {
    CONFIRM_PICKUP: { to: "COLLECTED", actors: ["DRIVER"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
  COLLECTED: {
    DEPART: { to: "OUT_FOR_DELIVERY", actors: ["DRIVER"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
  OUT_FOR_DELIVERY: {
    DELIVER: { to: "COMPLETED", actors: ["DRIVER"] },
    FAIL: { to: "FAILED", actors: ["DRIVER"] },
  },
  FAILED: {
    RESCHEDULE: { to: "OUT_FOR_DELIVERY", actors: ["OPERATOR", "SYSTEM"] },
    CANCEL: { to: "CANCELLED", actors: ["OPERATOR", "SYSTEM"] },
  },
};

export function transitionMission(
  from: MissionState,
  event: MissionEvent,
  actor: MissionActor,
): { ok: true; to: MissionState } | { ok: false; code: "INVALID_STATE" | "NOT_ALLOWED"; message: string } {
  const rule = MISSION_TABLE[from]?.[event];
  if (!rule) return { ok: false, code: "INVALID_STATE", message: `Transition ${from} + ${event} interdite` };
  if (!rule.actors.includes(actor)) return { ok: false, code: "NOT_ALLOWED", message: `L'acteur ${actor} ne peut pas ${event}` };
  return { ok: true, to: rule.to };
}

export const MISSION_TERMINAL: readonly MissionState[] = ["COMPLETED", "CANCELLED"];

export function isMissionActive(state: MissionState): boolean {
  return state !== "COMPLETED" && state !== "CANCELLED";
}
