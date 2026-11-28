import type { Payment, PaymentService } from "./service.js";

/**
 * Réconciliation quotidienne : relevé du prestataire ↔ paiements comptabilisés au ledger
 * (Blueprint, Partie 2 §4.5). Chaque écart est ouvert, classé, et bloque le reversement concerné.
 */

export interface StatementLine {
  providerReference: string;
  kind: "CAPTURE" | "REFUND";
  amount: number;
  currency: string;
  /** Frais prélevés par le prestataire sur cette ligne (unité mineure). */
  feeAmount?: number;
}

export type DiscrepancyKind =
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "DUPLICATE_LINE"
  | "MISSING_IN_LEDGER"
  | "MISSING_IN_STATEMENT"
  | "UNEXPECTED_FEE";

export interface Discrepancy {
  kind: DiscrepancyKind;
  providerReference: string;
  orderId?: string;
  expected?: number;
  actual?: number;
  detail: string;
  status: "OPEN";
  /** Propriétaire de l'écart : à assigner par l'Operations Center. */
  owner: string | null;
}

export interface ReconciliationReport {
  matched: number;
  discrepancies: readonly Discrepancy[];
  /** Commandes dont le reversement doit être gelé tant que l'écart est ouvert. */
  blockedOrderIds: readonly string[];
}

export interface ReconcileOptions {
  /** Frais attendus du prestataire en points de base du montant capturé (défaut : 0). */
  expectedFeeBps?: number;
}

export function reconcile(
  service: PaymentService,
  lines: readonly StatementLine[],
  options: ReconcileOptions = {},
): ReconciliationReport {
  const feeBps = options.expectedFeeBps ?? 0;
  const payments = new Map<string, Readonly<Payment>>();
  for (const p of service.list()) payments.set(p.providerReference, p);

  const discrepancies: Discrepancy[] = [];
  let matched = 0;
  const open = (d: Omit<Discrepancy, "status" | "owner">): void => {
    discrepancies.push({ ...d, status: "OPEN", owner: null });
  };

  const captures = new Map<string, StatementLine[]>();
  const refunds = new Map<string, StatementLine[]>();
  for (const line of lines) {
    const bucket = line.kind === "CAPTURE" ? captures : refunds;
    const list = bucket.get(line.providerReference) ?? [];
    list.push(line);
    bucket.set(line.providerReference, list);
  }

  for (const [ref, group] of captures) {
    const payment = payments.get(ref);
    const first = group[0]!;
    if (group.length > 1) {
      open({
        kind: "DUPLICATE_LINE",
        providerReference: ref,
        ...(payment ? { orderId: payment.orderId } : {}),
        detail: `${group.length} lignes de capture pour la même référence`,
      });
    }
    if (!payment || payment.capturedAmount === null) {
      open({
        kind: "MISSING_IN_LEDGER",
        providerReference: ref,
        ...(payment ? { orderId: payment.orderId } : {}),
        actual: first.amount,
        detail: payment ? "Capture au relevé non comptabilisée" : "Référence inconnue du système",
      });
      continue;
    }
    if (first.currency !== payment.currency) {
      open({ kind: "CURRENCY_MISMATCH", providerReference: ref, orderId: payment.orderId, detail: `${first.currency} ≠ ${payment.currency}` });
      continue;
    }
    if (first.amount !== payment.capturedAmount) {
      open({
        kind: "AMOUNT_MISMATCH",
        providerReference: ref,
        orderId: payment.orderId,
        expected: payment.capturedAmount,
        actual: first.amount,
        detail: "Montant capturé différent du ledger",
      });
      continue;
    }
    const expectedFee = Math.floor((first.amount * feeBps) / 10_000);
    const fee = first.feeAmount ?? 0;
    if (fee !== expectedFee) {
      open({
        kind: "UNEXPECTED_FEE",
        providerReference: ref,
        orderId: payment.orderId,
        expected: expectedFee,
        actual: fee,
        detail: "Frais du prestataire différents de ceux attendus",
      });
      continue;
    }
    if (group.length === 1) matched += 1;
  }

  for (const [ref, group] of refunds) {
    const payment = payments.get(ref);
    const total = group.reduce((s, l) => s + l.amount, 0);
    if (!payment) {
      open({ kind: "MISSING_IN_LEDGER", providerReference: ref, actual: total, detail: "Remboursement sur référence inconnue" });
    } else if (total !== payment.refundedAmount) {
      open({
        kind: "AMOUNT_MISMATCH",
        providerReference: ref,
        orderId: payment.orderId,
        expected: payment.refundedAmount,
        actual: total,
        detail: "Remboursements du relevé ≠ remboursements du ledger",
      });
    } else {
      matched += 1;
    }
  }

  for (const [ref, payment] of payments) {
    if (payment.capturedAmount !== null && !captures.has(ref)) {
      open({
        kind: "MISSING_IN_STATEMENT",
        providerReference: ref,
        orderId: payment.orderId,
        expected: payment.capturedAmount,
        detail: "Capture comptabilisée absente du relevé (décalage possible, à revérifier)",
      });
    }
    if (payment.refundedAmount > 0 && !refunds.has(ref)) {
      open({
        kind: "MISSING_IN_STATEMENT",
        providerReference: ref,
        orderId: payment.orderId,
        expected: payment.refundedAmount,
        detail: "Remboursement comptabilisé absent du relevé",
      });
    }
  }

  const blocked = new Set<string>();
  for (const d of discrepancies) if (d.orderId) blocked.add(d.orderId);
  return { matched, discrepancies, blockedOrderIds: [...blocked] };
}
