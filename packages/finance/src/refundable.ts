/**
 * Remboursements : plafond remboursable et plan de remboursement.
 *
 * Le client ne peut jamais être remboursé au-delà de ce qui a été encaissé, en tenant compte des
 * remboursements déjà effectués et des montants réservés (litige en cours). La commission reversée à
 * la plateforme est calculée proportionnellement sur la part remboursée, sans flottant.
 */
import { assertMinor } from "./money.js";

export interface RefundableInput {
  readonly capturedMinor: number;
  readonly alreadyRefundedMinor: number;
  readonly reservedMinor: number;
}

/** Plafond encore remboursable au client. */
export function maxRefundableMinor(input: RefundableInput): number {
  assertMinor(input.capturedMinor, "Encaissé");
  assertMinor(input.alreadyRefundedMinor, "Déjà remboursé");
  assertMinor(input.reservedMinor, "Réservé");
  const remaining = input.capturedMinor - input.alreadyRefundedMinor - input.reservedMinor;
  return remaining > 0 ? remaining : 0;
}

export interface RefundPlanInput extends RefundableInput {
  /** Montant demandé par le client / la décision support. */
  readonly requestedMinor: number;
  /** Brut de la vente (base de répartition commission/remboursement). */
  readonly grossMinor: number;
  /** Commission encaissée sur la vente. */
  readonly commissionMinor: number;
  /** Politique : la commission suit-elle le remboursement (annulée au prorata) ? */
  readonly refundCommission: boolean;
}

export interface RefundPlan {
  readonly approvedRefundMinor: number;
  readonly commissionReversedMinor: number;
  readonly remainingRefundableMinor: number;
  /** Vrai si le montant demandé dépassait le plafond et a été tronqué. */
  readonly capped: boolean;
}

/** Construit le plan de remboursement : plafonné, avec commission éventuellement annulée au prorata. */
export function planRefund(input: RefundPlanInput): RefundPlan {
  assertMinor(input.requestedMinor, "Remboursement demandé");
  assertMinor(input.grossMinor, "Brut");
  assertMinor(input.commissionMinor, "Commission");
  const remainingRefundableMinor = maxRefundableMinor(input);
  const approvedRefundMinor = Math.min(input.requestedMinor, remainingRefundableMinor);
  let commissionReversedMinor = 0;
  if (input.refundCommission && input.grossMinor > 0 && approvedRefundMinor > 0) {
    const reversed = (BigInt(input.commissionMinor) * BigInt(approvedRefundMinor)) / BigInt(input.grossMinor);
    commissionReversedMinor = Number(reversed);
  }
  return {
    approvedRefundMinor,
    commissionReversedMinor,
    remainingRefundableMinor: remainingRefundableMinor - approvedRefundMinor,
    capped: input.requestedMinor > approvedRefundMinor,
  };
}
