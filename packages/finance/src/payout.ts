/**
 * Éligibilité au reversement vendeur.
 *
 * Ce module ne fait QUE juger l'éligibilité comptable d'un montant. Il ne déclenche aucun paiement :
 * l'exécution réelle exige un prestataire (PayDunya) non branché. Un montant éligible peut donc être
 * « dû » sans être « payé » — distinction essentielle pour ne jamais simuler un encaissement.
 */
import { assertMinor } from "./money.js";

export interface PayoutEligibilityInput {
  readonly orderPaid: boolean;
  readonly deliveredAt?: number;
  readonly now: number;
  /** Fenêtre d'exercice du droit de retour pendant laquelle on retient le règlement. */
  readonly returnWindowDays: number;
  readonly openDispute: boolean;
  readonly amountDueMinor: number;
  readonly minPayoutMinor: number;
  readonly sellerVerified: boolean;
  /** Blocage administratif éventuel (audit, fraude). */
  readonly payoutHoldUntil?: number;
}

export interface PayoutEligibility {
  readonly eligible: boolean;
  readonly reasons: readonly string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function payoutEligibility(input: PayoutEligibilityInput): PayoutEligibility {
  assertMinor(input.amountDueMinor, "Montant dû");
  assertMinor(input.minPayoutMinor, "Minimum de reversement");
  if (!Number.isInteger(input.returnWindowDays) || input.returnWindowDays < 0) throw new RangeError("Fenêtre de retour invalide");

  const reasons: string[] = [];
  if (!input.orderPaid) reasons.push("La commande n'est pas encore réglée");
  if (!input.sellerVerified) reasons.push("Compte vendeur non vérifié");
  if (input.deliveredAt === undefined) {
    reasons.push("Livraison non confirmée");
  } else {
    const holdUntil = input.deliveredAt + input.returnWindowDays * 24 * 60 * 60 * 1000;
    if (input.now < holdUntil) reasons.push("Fenêtre de retour encore ouverte");
  }
  if (input.openDispute) reasons.push("Litige en cours");
  if (input.payoutHoldUntil !== undefined && input.now < input.payoutHoldUntil) reasons.push("Reversement gelé par l'administration");
  if (input.amountDueMinor < input.minPayoutMinor) reasons.push("Montant inférieur au minimum de reversement");

  return { eligible: reasons.length === 0, reasons };
}
