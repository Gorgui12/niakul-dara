/**
 * Machine à états d'une sous-commande vendeur (SellerOrder).
 * Source : Blueprint, Partie 2, §3.1. Logique pure : aucune I/O, aucune horloge implicite.
 */

export const SELLER_ORDER_STATES = [
  "CREATED",
  "EXPIRED",
  "PAID",
  "ACCEPTED",
  "REJECTED",
  "REFUND_PENDING",
  "REFUNDED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "PICKUP_ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURN_TO_SELLER",
  "RETURN_REQUESTED",
  "COMPLETED",
  "CANCELLED",
] as const;

export type SellerOrderState = (typeof SELLER_ORDER_STATES)[number];

export type Actor = "SYSTEM" | "BUYER" | "SELLER" | "CARRIER" | "SUPPORT" | "OPERATOR";

export type SellerOrderEvent =
  | "PAYMENT_CONFIRMED"
  | "EXPIRE"
  | "SELLER_ACCEPT"
  | "SELLER_REJECT"
  | "ACCEPTANCE_TIMEOUT"
  | "REFUND_STARTED"
  | "REFUND_DONE"
  | "START_PREPARATION"
  | "MARK_READY"
  | "ASSIGN_PICKUP"
  | "PICKUP_DONE"
  | "ENTER_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERY_CONFIRMED"
  | "DELIVERY_FAILED"
  | "RESCHEDULE"
  | "RETURN_TO_SELLER"
  | "WITHDRAWAL_WINDOW_ELAPSED"
  | "REQUEST_RETURN"
  | "CANCEL";

/** Preuves exigibles pour effectuer une transition. */
export type Proof =
  | "PROVIDER_REFERENCE"
  | "PARCEL_PHOTO"
  | "CARRIER_SCAN"
  | "DELIVERY_CODE"
  | "CARRIER_ATTESTATION"
  | "REASON";

interface TransitionRule {
  to: SellerOrderState;
  actors: readonly Actor[];
  /** Toutes ces preuves sont exigées. */
  requires?: readonly Proof[];
  /** Au moins une de ces preuves est exigée (ex. photo du colis OU scan transporteur). */
  requiresAnyOf?: readonly Proof[];
}

type Table = Partial<Record<SellerOrderState, Partial<Record<SellerOrderEvent, TransitionRule>>>>;

const TABLE: Table = {
  CREATED: {
    PAYMENT_CONFIRMED: { to: "PAID", actors: ["SYSTEM"], requires: ["PROVIDER_REFERENCE"] },
    EXPIRE: { to: "EXPIRED", actors: ["SYSTEM"] },
    CANCEL: { to: "CANCELLED", actors: ["BUYER", "SYSTEM"] },
  },
  PAID: {
    SELLER_ACCEPT: { to: "ACCEPTED", actors: ["SELLER"] },
    SELLER_REJECT: { to: "REJECTED", actors: ["SELLER"], requires: ["REASON"] },
    ACCEPTANCE_TIMEOUT: { to: "REJECTED", actors: ["SYSTEM"] },
    CANCEL: { to: "CANCELLED", actors: ["BUYER", "SUPPORT"] },
  },
  REJECTED: { REFUND_STARTED: { to: "REFUND_PENDING", actors: ["SYSTEM"] } },
  CANCELLED: { REFUND_STARTED: { to: "REFUND_PENDING", actors: ["SYSTEM"] } },
  REFUND_PENDING: { REFUND_DONE: { to: "REFUNDED", actors: ["SYSTEM", "OPERATOR"] } },
  ACCEPTED: {
    START_PREPARATION: { to: "PREPARING", actors: ["SELLER"] },
    CANCEL: { to: "CANCELLED", actors: ["SELLER", "SUPPORT"], requires: ["REASON"] },
  },
  PREPARING: {
    MARK_READY: { to: "READY_FOR_PICKUP", actors: ["SELLER"] },
    CANCEL: { to: "CANCELLED", actors: ["SELLER", "SUPPORT"], requires: ["REASON"] },
  },
  READY_FOR_PICKUP: {
    ASSIGN_PICKUP: { to: "PICKUP_ASSIGNED", actors: ["SYSTEM", "OPERATOR"] },
  },
  PICKUP_ASSIGNED: {
    PICKUP_DONE: { to: "PICKED_UP", actors: ["CARRIER"], requiresAnyOf: ["PARCEL_PHOTO", "CARRIER_SCAN"] },
    ASSIGN_PICKUP: { to: "PICKUP_ASSIGNED", actors: ["OPERATOR", "SYSTEM"] }, // réaffectation
  },
  PICKED_UP: { ENTER_TRANSIT: { to: "IN_TRANSIT", actors: ["CARRIER", "SYSTEM"] } },
  IN_TRANSIT: { OUT_FOR_DELIVERY: { to: "OUT_FOR_DELIVERY", actors: ["CARRIER", "SYSTEM"] } },
  OUT_FOR_DELIVERY: {
    DELIVERY_CONFIRMED: {
      to: "DELIVERED",
      actors: ["CARRIER"],
      // Code de livraison saisi par le coursier, OU attestation du transporteur si la politique de preuve l'autorise.
      requiresAnyOf: ["DELIVERY_CODE", "CARRIER_ATTESTATION"],
    },
    DELIVERY_FAILED: { to: "DELIVERY_FAILED", actors: ["CARRIER"], requires: ["REASON"] },
  },
  DELIVERY_FAILED: {
    RESCHEDULE: { to: "OUT_FOR_DELIVERY", actors: ["OPERATOR", "SYSTEM"] },
    RETURN_TO_SELLER: { to: "RETURN_TO_SELLER", actors: ["OPERATOR", "SYSTEM"] },
  },
  DELIVERED: {
    WITHDRAWAL_WINDOW_ELAPSED: { to: "COMPLETED", actors: ["SYSTEM"] },
    REQUEST_RETURN: { to: "RETURN_REQUESTED", actors: ["BUYER"], requires: ["REASON"] },
  },
};

export interface TransitionInput {
  from: SellerOrderState;
  event: SellerOrderEvent;
  actor: Actor;
  proofs?: readonly Proof[];
}

export type TransitionResult =
  | { ok: true; to: SellerOrderState }
  | { ok: false; code: "INVALID_TRANSITION" | "ACTOR_NOT_ALLOWED" | "MISSING_PROOF"; message: string };

/** Calcule la transition. Ne modifie rien : l'appelant persiste le nouvel état et émet l'événement d'audit. */
export function transition(input: TransitionInput): TransitionResult {
  const rule = TABLE[input.from]?.[input.event];
  if (!rule) {
    return {
      ok: false,
      code: "INVALID_TRANSITION",
      message: `Transition interdite : ${input.from} --${input.event}-->`,
    };
  }
  if (!rule.actors.includes(input.actor)) {
    return {
      ok: false,
      code: "ACTOR_NOT_ALLOWED",
      message: `${input.actor} ne peut pas déclencher ${input.event} depuis ${input.from}`,
    };
  }
  const provided = new Set(input.proofs ?? []);
  const missing = (rule.requires ?? []).filter((p) => !provided.has(p));
  if (missing.length > 0) {
    return { ok: false, code: "MISSING_PROOF", message: `Preuves manquantes : ${missing.join(", ")}` };
  }
  if (rule.requiresAnyOf && !rule.requiresAnyOf.some((p) => provided.has(p))) {
    return {
      ok: false,
      code: "MISSING_PROOF",
      message: `Au moins une preuve requise parmi : ${rule.requiresAnyOf.join(", ")}`,
    };
  }
  return { ok: true, to: rule.to };
}

/** États terminaux : plus aucune transition sortante dans la table (hors flux retours, traité à part). */
export function isTerminal(state: SellerOrderState): boolean {
  return !TABLE[state] || Object.keys(TABLE[state] ?? {}).length === 0;
}
