/**
 * Rapprochement : confronte les écritures internes (grand livre) au relevé d'un prestataire.
 *
 * Ce module ne « corrige » jamais automatiquement un écart : il classe chaque ligne et exige une
 * résolution explicite et tracée. Rien n'est apparié par approximation : montants et devises doivent
 * correspondre exactement, sinon la ligne est signalée.
 */
export type ReconKind = "CAPTURE" | "REFUND" | "PAYOUT" | "FEE" | "CHARGEBACK";
export type ReconStatusValue = "SUCCEEDED" | "PENDING" | "FAILED";

export interface InternalTxn {
  readonly providerReference: string;
  readonly kind: ReconKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly occurredAt: number;
  readonly status: ReconStatusValue;
  readonly feeMinor?: number;
}

export interface ProviderStatementLine {
  readonly providerReference: string;
  readonly kind: ReconKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly occurredAt: number;
  readonly feeMinor?: number;
  readonly status?: ReconStatusValue;
}

export type ReconciliationItemStatus =
  | "MATCHED"
  | "INTERNAL_ONLY"
  | "PROVIDER_ONLY"
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "STATUS_MISMATCH"
  | "DUPLICATE_SUSPECTED"
  | "RESOLVED";

export interface ReconciliationResolution {
  readonly by: string;
  readonly at: number;
  readonly note: string;
  readonly action: "ACCEPT_PROVIDER" | "ACCEPT_INTERNAL" | "MANUAL_ADJUSTMENT" | "ESCALATED";
}

export interface ReconciliationItem {
  readonly providerReference: string;
  readonly kind: ReconKind;
  readonly currency: string;
  readonly status: ReconciliationItemStatus;
  readonly internalAmountMinor?: number;
  readonly providerAmountMinor?: number;
  readonly differenceMinor?: number;
  readonly feeMinor?: number;
  readonly notes: readonly string[];
  readonly resolution?: ReconciliationResolution;
}

export interface ReconciliationSummary {
  readonly total: number;
  readonly matched: number;
  readonly discrepancies: number;
  readonly byStatus: Readonly<Record<ReconciliationItemStatus, number>>;
  readonly internalTotalMinor: number;
  readonly providerTotalMinor: number;
  readonly differenceMinor: number;
  /** Vrai si toutes les lignes sont appariées ou explicitement résolues. */
  readonly intact: boolean;
}

export interface ReconciliationRun {
  readonly id: string;
  readonly provider: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly createdAt: number;
  readonly items: readonly ReconciliationItem[];
  readonly summary: ReconciliationSummary;
}

export interface ReconciliationInput {
  readonly id: string;
  readonly provider: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly createdAt: number;
  readonly internal: readonly InternalTxn[];
  readonly statement: readonly ProviderStatementLine[];
}

const ALL_STATUSES: readonly ReconciliationItemStatus[] = [
  "MATCHED",
  "INTERNAL_ONLY",
  "PROVIDER_ONLY",
  "AMOUNT_MISMATCH",
  "CURRENCY_MISMATCH",
  "STATUS_MISMATCH",
  "DUPLICATE_SUSPECTED",
  "RESOLVED",
];

function group<T extends { providerReference: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.providerReference);
    if (list) list.push(row);
    else map.set(row.providerReference, [row]);
  }
  return map;
}

function summarize(items: readonly ReconciliationItem[]): ReconciliationSummary {
  const byStatus = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<ReconciliationItemStatus, number>;
  let internalTotalMinor = 0;
  let providerTotalMinor = 0;
  for (const item of items) {
    byStatus[item.status]++;
    internalTotalMinor += item.internalAmountMinor ?? 0;
    providerTotalMinor += item.providerAmountMinor ?? 0;
  }
  const matched = byStatus.MATCHED + byStatus.RESOLVED;
  const discrepancies = items.length - matched;
  return {
    total: items.length,
    matched,
    discrepancies,
    byStatus,
    internalTotalMinor,
    providerTotalMinor,
    differenceMinor: providerTotalMinor - internalTotalMinor,
    intact: discrepancies === 0,
  };
}

export function runReconciliation(input: ReconciliationInput): ReconciliationRun {
  const internalGroups = group(input.internal);
  const statementGroups = group(input.statement);
  const refs = [...new Set([...internalGroups.keys(), ...statementGroups.keys()])].sort((a, b) => a.localeCompare(b));

  const items: ReconciliationItem[] = [];
  for (const ref of refs) {
    const internals = internalGroups.get(ref) ?? [];
    const statement = statementGroups.get(ref) ?? [];
    const firstInternal = internals[0];
    const firstStatement = statement[0];
    const kind = firstStatement?.kind ?? firstInternal?.kind ?? "CAPTURE";
    const internalCurrency = firstInternal?.currency;
    const providerCurrency = firstStatement?.currency;
    const currency = providerCurrency ?? internalCurrency ?? "XOF";
    const notes: string[] = [];
    const internalPart = firstInternal ? { internalAmountMinor: firstInternal.amountMinor } : {};
    const providerPart = firstStatement ? { providerAmountMinor: firstStatement.amountMinor } : {};

    if (internals.length > 1 || statement.length > 1) {
      notes.push(`Références multiples (interne ${internals.length}, prestataire ${statement.length}) : doublon probable`);
      items.push({ providerReference: ref, kind, currency, status: "DUPLICATE_SUSPECTED", notes: Object.freeze(notes), ...internalPart, ...providerPart });
      continue;
    }
    if (firstInternal && !firstStatement) {
      items.push({ providerReference: ref, kind, currency, status: "INTERNAL_ONLY", internalAmountMinor: firstInternal.amountMinor, notes: Object.freeze(["Présent en interne, absent du relevé prestataire"]) });
      continue;
    }
    if (!firstInternal && firstStatement) {
      items.push({ providerReference: ref, kind, currency, status: "PROVIDER_ONLY", providerAmountMinor: firstStatement.amountMinor, notes: Object.freeze(["Présent au relevé, absent en interne"]) });
      continue;
    }
    if (!firstInternal || !firstStatement) continue;

    if (firstInternal.currency.toUpperCase() !== firstStatement.currency.toUpperCase()) {
      notes.push(`Devises divergentes : ${firstInternal.currency} ≠ ${firstStatement.currency}`);
      items.push({ providerReference: ref, kind, currency, status: "CURRENCY_MISMATCH", internalAmountMinor: firstInternal.amountMinor, providerAmountMinor: firstStatement.amountMinor, notes: Object.freeze(notes) });
      continue;
    }
    if (firstInternal.amountMinor !== firstStatement.amountMinor) {
      const difference = firstStatement.amountMinor - firstInternal.amountMinor;
      notes.push(`Écart de montant : ${difference > 0 ? "+" : ""}${difference} unité(s) mineure(s)`);
      const feeMinor = firstStatement.feeMinor;
      if (feeMinor !== undefined && difference === -feeMinor) notes.push("Écart égal aux frais prestataire (à confirmer)");
      items.push({ providerReference: ref, kind, currency, status: "AMOUNT_MISMATCH", internalAmountMinor: firstInternal.amountMinor, providerAmountMinor: firstStatement.amountMinor, differenceMinor: difference, ...(feeMinor !== undefined ? { feeMinor } : {}), notes: Object.freeze(notes) });
      continue;
    }
    if (firstStatement.status !== undefined && firstStatement.status !== firstInternal.status) {
      notes.push(`Statuts divergents : interne ${firstInternal.status} ≠ prestataire ${firstStatement.status}`);
      items.push({ providerReference: ref, kind, currency, status: "STATUS_MISMATCH", internalAmountMinor: firstInternal.amountMinor, providerAmountMinor: firstStatement.amountMinor, notes: Object.freeze(notes) });
      continue;
    }
    const feeMinor = firstStatement.feeMinor ?? firstInternal.feeMinor;
    items.push({ providerReference: ref, kind, currency, status: "MATCHED", internalAmountMinor: firstInternal.amountMinor, providerAmountMinor: firstStatement.amountMinor, ...(feeMinor !== undefined ? { feeMinor } : {}), notes: Object.freeze([]) });
  }

  const frozenItems = Object.freeze(items.map((item) => Object.freeze(item)));
  return {
    id: input.id,
    provider: input.provider,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    createdAt: input.createdAt,
    items: frozenItems,
    summary: summarize(frozenItems),
  };
}

/** Applique une résolution : la ligne passe en RESOLVED, le résumé est recalculé. */
export function resolveReconciliationItem(
  run: ReconciliationRun,
  providerReference: string,
  kind: ReconKind,
  resolution: ReconciliationResolution,
): ReconciliationRun {
  let found = false;
  const items = run.items.map((item) => {
    if (item.providerReference !== providerReference || item.kind !== kind) return item;
    found = true;
    return Object.freeze({ ...item, status: "RESOLVED" as const, resolution: Object.freeze({ ...resolution }) });
  });
  if (!found) throw new RangeError(`Ligne de rapprochement introuvable : ${providerReference}/${kind}`);
  const frozenItems = Object.freeze(items);
  return { ...run, items: frozenItems, summary: summarize(frozenItems) };
}

/** Total des frais prestataire d'un relevé. */
export function providerFeesMinor(lines: readonly ProviderStatementLine[]): number {
  return lines.reduce((sum, line) => sum + (line.feeMinor ?? 0), 0);
}

/** Montant net d'un relevé : montants moins frais. */
export function providerNetMinor(lines: readonly ProviderStatementLine[]): number {
  return lines.reduce((sum, line) => sum + line.amountMinor - (line.feeMinor ?? 0), 0);
}
