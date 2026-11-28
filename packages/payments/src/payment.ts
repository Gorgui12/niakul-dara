/**
 * Machine à états d'un paiement (Blueprint, Partie 2 §3.2). Logique pure.
 *
 *   INITIATED → PENDING → SUCCEEDED | FAILED | EXPIRED
 *   EXPIRED → SUCCEEDED (succès tardif : argent réellement reçu, anomalie à traiter par un humain)
 *   SUCCEEDED → PARTIALLY_REFUNDED → REFUNDED
 *   SUCCEEDED / PARTIALLY_REFUNDED → DISPUTED
 */

export const PAYMENT_STATES = [
  "INITIATED",
  "PENDING",
  "SUCCEEDED",
  "FAILED",
  "EXPIRED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
  "DISPUTED",
] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

export type PaymentEvent =
  | "MARK_PENDING"
  | "SUCCEED"
  | "FAIL"
  | "EXPIRE"
  | "REFUND_PARTIAL"
  | "REFUND_FULL"
  | "DISPUTE";

const TABLE: Partial<Record<PaymentState, Partial<Record<PaymentEvent, PaymentState>>>> = {
  INITIATED: { MARK_PENDING: "PENDING", FAIL: "FAILED" },
  PENDING: { SUCCEED: "SUCCEEDED", FAIL: "FAILED", EXPIRE: "EXPIRED" },
  EXPIRED: { SUCCEED: "SUCCEEDED" },
  SUCCEEDED: { REFUND_PARTIAL: "PARTIALLY_REFUNDED", REFUND_FULL: "REFUNDED", DISPUTE: "DISPUTED" },
  PARTIALLY_REFUNDED: { REFUND_PARTIAL: "PARTIALLY_REFUNDED", REFUND_FULL: "REFUNDED", DISPUTE: "DISPUTED" },
};

export function nextPaymentState(from: PaymentState, event: PaymentEvent): PaymentState | null {
  return TABLE[from]?.[event] ?? null;
}

/** Vrai si l'argent a réellement été capturé à un moment donné. */
export function wasCaptured(state: PaymentState): boolean {
  return state === "SUCCEEDED" || state === "PARTIALLY_REFUNDED" || state === "REFUNDED" || state === "DISPUTED";
}
