/**
 * Calcul de commission en points de base, sans flottants.
 * Arrondi : la commission est arrondie à l'unité inférieure ; le vendeur reçoit le reste,
 * ce qui garantit commission + part vendeur = montant exact.
 */
export function splitCommission(amount: number, commissionBps: number): { commission: number; sellerShare: number } {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError("Montant invalide");
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10_000) {
    throw new RangeError("Taux de commission invalide (0–10000 bps)");
  }
  const commission = Math.floor((amount * commissionBps) / 10_000);
  return { commission, sellerShare: amount - commission };
}
