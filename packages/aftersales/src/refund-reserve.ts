import type { Ledger } from "@nakul/ledger";

/**
 * Réserve de remboursement : quand les fonds d'une commande ont déjà été répartis (vendeur + commission),
 * un remboursement exige d'abord d'inverser cette répartition. L'inversion RE-CRÉDITE les fonds clients en attente
 * de la commande (CUSTOMER_FUNDS_HELD, ownerId = commande) ; le remboursement confirmé par le prestataire les
 * consomme ensuite par le chemin normal de payments (aucun cas particulier côté paiements).
 *
 * Hypothèse : les fonds d'une commande sont soit entièrement en attente (avant livraison), soit entièrement répartis.
 */

export interface SettlementInfo {
  orderId: string;
  sellerId: string;
  currency: string;
  /** Montant brut payé pour la commande. */
  grossMinor: number;
  /** Commission prélevée sur ce montant brut à la livraison. */
  commissionMinor: number;
}

export type ReserveResult =
  | { kind: "NOT_NEEDED" }
  | {
      kind: "RESERVED";
      transactionId: string;
      sellerPartMinor: number;
      commissionPartMinor: number;
      replayed: boolean;
    }
  | { kind: "SELLER_BALANCE_INSUFFICIENT"; shortfallMinor: number };

export function reserveRefund(
  ledger: Ledger,
  key: string,
  settlement: SettlementInfo,
  amountMinor: number,
): ReserveResult {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new RangeError("Montant de remboursement invalide");
  if (amountMinor > settlement.grossMinor) throw new RangeError("Remboursement supérieur au montant de la commande");

  const idempotencyKey = `refund-reserve:${key}`;
  const replay = ledger.findByKey(idempotencyKey);
  if (replay) {
    const sum = (account: string) =>
      replay.postings.filter((p) => p.account === account && p.side === "DEBIT").reduce((s, p) => s + p.amount, 0);
    const commission = sum("PLATFORM_COMMISSION");
    return {
      kind: "RESERVED",
      transactionId: replay.id,
      sellerPartMinor: sum("SELLER_PENDING") + sum("SELLER_AVAILABLE"),
      commissionPartMinor: commission,
      replayed: true,
    };
  }

  if (ledger.balance("CUSTOMER_FUNDS_HELD", settlement.orderId) >= amountMinor) return { kind: "NOT_NEEDED" };

  const product = amountMinor * settlement.commissionMinor;
  if (!Number.isSafeInteger(product)) throw new RangeError("Montants trop grands pour le calcul proportionnel");
  // Commission restituée arrondie à l'inférieur, comme à la vente : la plateforme porte l'arrondi.
  const commissionPart = Math.floor(product / settlement.grossMinor);
  const sellerPart = amountMinor - commissionPart;

  const pending = Math.max(0, ledger.balance("SELLER_PENDING", settlement.sellerId));
  const available = Math.max(0, ledger.balance("SELLER_AVAILABLE", settlement.sellerId));
  const fromPending = Math.min(pending, sellerPart);
  const fromAvailable = sellerPart - fromPending;
  if (fromAvailable > available) {
    return { kind: "SELLER_BALANCE_INSUFFICIENT", shortfallMinor: fromAvailable - available };
  }

  const postings = [
    { account: "CUSTOMER_FUNDS_HELD" as const, side: "CREDIT" as const, amount: amountMinor, ownerId: settlement.orderId },
    ...(fromPending > 0
      ? [{ account: "SELLER_PENDING" as const, side: "DEBIT" as const, amount: fromPending, ownerId: settlement.sellerId }]
      : []),
    ...(fromAvailable > 0
      ? [{ account: "SELLER_AVAILABLE" as const, side: "DEBIT" as const, amount: fromAvailable, ownerId: settlement.sellerId }]
      : []),
    ...(commissionPart > 0 ? [{ account: "PLATFORM_COMMISSION" as const, side: "DEBIT" as const, amount: commissionPart }] : []),
  ];
  const { transaction } = ledger.post({
    idempotencyKey,
    currency: settlement.currency,
    description: "Inversion de la répartition pour remboursement",
    reference: settlement.orderId,
    postings,
  });
  return { kind: "RESERVED", transactionId: transaction.id, sellerPartMinor: sellerPart, commissionPartMinor: commissionPart, replayed: false };
}
