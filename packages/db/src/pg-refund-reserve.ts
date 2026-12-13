import type { ReserveResult, SettlementInfo } from "@nakul/aftersales";
import type { PgLedger } from "./pg-ledger.js";
import type { Db } from "./pg-tx.js";

/**
 * Réserve de remboursement, version transactionnelle : inverse la répartition (vendeur + commission) en
 * re-créditant les fonds clients en attente de la commande. Idempotent par clé, comme la version mémoire.
 */
export async function reserveRefundIn(
  ledger: PgLedger,
  tx: Db,
  key: string,
  settlement: SettlementInfo,
  amountMinor: number,
): Promise<ReserveResult> {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new RangeError("Montant de remboursement invalide");
  if (amountMinor > settlement.grossMinor) throw new RangeError("Remboursement supérieur au montant de la commande");

  const idempotencyKey = `refund-reserve:${key}`;
  const replay = await ledger.findByKeyIn(tx, idempotencyKey);
  if (replay) {
    const p = await tx.query<{ account: string; side: string; total: string }>(
      `SELECT account, side, sum(amount)::text AS total FROM ledger_postings WHERE transaction_id = $1 GROUP BY account, side`, [replay.id]);
    const debit = (account: string) => Number(p.rows.find((r) => r.account === account && r.side === "DEBIT")?.total ?? 0);
    return {
      kind: "RESERVED",
      transactionId: String(replay.id),
      sellerPartMinor: debit("SELLER_PENDING") + debit("SELLER_AVAILABLE"),
      commissionPartMinor: debit("PLATFORM_COMMISSION"),
      replayed: true,
    };
  }

  if ((await ledger.balanceIn(tx, "CUSTOMER_FUNDS_HELD", settlement.orderId, settlement.currency)) >= amountMinor) return { kind: "NOT_NEEDED" };

  const product = amountMinor * settlement.commissionMinor;
  if (!Number.isSafeInteger(product)) throw new RangeError("Montants trop grands pour le calcul proportionnel");
  const commissionPart = Math.floor(product / settlement.grossMinor);
  const sellerPart = amountMinor - commissionPart;

  const pending = Math.max(0, await ledger.balanceIn(tx, "SELLER_PENDING", settlement.sellerId, settlement.currency));
  const available = Math.max(0, await ledger.balanceIn(tx, "SELLER_AVAILABLE", settlement.sellerId, settlement.currency));
  const fromPending = Math.min(pending, sellerPart);
  const fromAvailable = sellerPart - fromPending;
  if (fromAvailable > available) return { kind: "SELLER_BALANCE_INSUFFICIENT", shortfallMinor: fromAvailable - available };

  const { transaction } = await ledger.postIn(tx, {
    idempotencyKey,
    currency: settlement.currency,
    description: "Inversion de la répartition pour remboursement",
    reference: settlement.orderId,
    postings: [
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: amountMinor, ownerId: settlement.orderId },
      ...(fromPending > 0 ? [{ account: "SELLER_PENDING" as const, side: "DEBIT" as const, amount: fromPending, ownerId: settlement.sellerId }] : []),
      ...(fromAvailable > 0 ? [{ account: "SELLER_AVAILABLE" as const, side: "DEBIT" as const, amount: fromAvailable, ownerId: settlement.sellerId }] : []),
      ...(commissionPart > 0 ? [{ account: "PLATFORM_COMMISSION" as const, side: "DEBIT" as const, amount: commissionPart }] : []),
    ],
  });
  return { kind: "RESERVED", transactionId: String(transaction.id), sellerPartMinor: sellerPart, commissionPartMinor: commissionPart, replayed: false };
}
