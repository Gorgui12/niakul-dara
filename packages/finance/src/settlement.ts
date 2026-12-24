/**
 * Règlements vendeurs : calcul du net dû (explicable ligne à ligne) et lots de reversement
 * avec machine à états et protection anti-double-paiement.
 *
 * Rien ici n'envoie d'argent : aucun prestataire de paiement réel n'est branché. Les lots sont des
 * objets de gouvernance (créé → approuvé → transmis → payé/échoué) dont la transmission reste une
 * étape tracée, jamais une écriture financière réelle.
 */
import { assertMinor, assertSameCurrency, assertSignedMinor, normalizeCode, subMinor } from "./money.js";
import type { CommissionSnapshot } from "./commission.js";

export interface SellerSettlementInput {
  readonly currency: string;
  /** Brut marchandise, avant remise vendeur. */
  readonly itemSubtotalMinor: number;
  /** Remises financées par le vendeur (≥ 0). */
  readonly sellerDiscountMinor: number;
  /** Commission déjà figée (instantané). Sa devise doit correspondre. */
  readonly commission: CommissionSnapshot;
  /** Frais de livraison collectés au client et attribués au vendeur (≥ 0). */
  readonly deliveryCollectedMinor: number;
  /** Part de livraison restée à la charge du vendeur (≥ 0). */
  readonly deliveryBorneBySellerMinor: number;
  /** Remboursements déjà consentis (≥ 0). */
  readonly refundsMinor: number;
  /** Commission annulée suite à retours/annulations (≥ 0). */
  readonly returnsCommissionReversedMinor?: number;
  /** Ajustements signés (correction, geste commercial, litige). */
  readonly adjustmentsMinor?: number;
}

export interface SettlementLine {
  readonly label: string;
  readonly amountMinor: number;
}

export interface SellerSettlement {
  readonly currency: string;
  readonly itemSubtotalMinor: number;
  readonly sellerDiscountMinor: number;
  readonly merchandiseNetMinor: number;
  readonly commissionMinor: number;
  readonly sellerShareMinor: number;
  readonly deliveryCollectedMinor: number;
  readonly deliveryBorneBySellerMinor: number;
  readonly refundsMinor: number;
  readonly returnsCommissionReversedMinor: number;
  readonly adjustmentsMinor: number;
  readonly netDueMinor: number;
  readonly lines: readonly SettlementLine[];
}

/** Calcule le net dû à un vendeur pour un groupe de ventes, avec justification complète. */
export function computeSellerSettlement(input: SellerSettlementInput): SellerSettlement {
  const currency = normalizeCode(input.currency);
  assertSameCurrency(currency, input.commission.currency);
  assertMinor(input.itemSubtotalMinor, "Sous-total articles");
  assertMinor(input.sellerDiscountMinor, "Remise vendeur");
  assertMinor(input.deliveryCollectedMinor, "Livraison collectée");
  assertMinor(input.deliveryBorneBySellerMinor, "Livraison à charge vendeur");
  assertMinor(input.refundsMinor, "Remboursements");
  assertMinor(input.returnsCommissionReversedMinor ?? 0, "Commission annulée");
  assertSignedMinor(input.adjustmentsMinor ?? 0, "Ajustements");
  if (input.sellerDiscountMinor > input.itemSubtotalMinor) throw new RangeError("Remise vendeur supérieure au sous-total");

  const merchandiseNetMinor = subMinor(input.itemSubtotalMinor, input.sellerDiscountMinor);
  const commissionMinor = input.commission.commissionMinor;
  const sellerShareMinor = input.commission.sellerShareMinor;
  const returnsCommissionReversedMinor = input.returnsCommissionReversedMinor ?? 0;
  const adjustmentsMinor = input.adjustmentsMinor ?? 0;

  const deliveryNet = input.deliveryCollectedMinor - input.deliveryBorneBySellerMinor;
  const netDueMinor =
    sellerShareMinor + deliveryNet - input.refundsMinor + returnsCommissionReversedMinor + adjustmentsMinor;
  assertSignedMinor(netDueMinor, "Net dû");

  const lines: SettlementLine[] = [
    { label: "Sous-total articles", amountMinor: input.itemSubtotalMinor },
    { label: "Remises vendeur", amountMinor: -input.sellerDiscountMinor },
    { label: "Commission plateforme", amountMinor: -commissionMinor },
    { label: "Livraison collectée", amountMinor: input.deliveryCollectedMinor },
    { label: "Livraison à charge du vendeur", amountMinor: -input.deliveryBorneBySellerMinor },
    { label: "Remboursements", amountMinor: -input.refundsMinor },
    { label: "Commission annulée (retours)", amountMinor: returnsCommissionReversedMinor },
    { label: "Ajustements", amountMinor: adjustmentsMinor },
  ];

  return {
    currency,
    itemSubtotalMinor: input.itemSubtotalMinor,
    sellerDiscountMinor: input.sellerDiscountMinor,
    merchandiseNetMinor,
    commissionMinor,
    sellerShareMinor,
    deliveryCollectedMinor: input.deliveryCollectedMinor,
    deliveryBorneBySellerMinor: input.deliveryBorneBySellerMinor,
    refundsMinor: input.refundsMinor,
    returnsCommissionReversedMinor,
    adjustmentsMinor,
    netDueMinor,
    lines,
  };
}

export type SettlementBatchStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "TRANSMITTED"
  | "PAID"
  | "FAILED"
  | "CANCELLED";

const TERMINAL: ReadonlySet<SettlementBatchStatus> = new Set(["PAID", "CANCELLED"]);

export interface SettlementBatch {
  readonly id: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly status: SettlementBatchStatus;
  readonly itemIds: readonly string[];
  readonly settlementTotalMinor: number;
  readonly deductionsMinor: number;
  readonly netMinor: number;
  readonly createdAt: number;
  readonly createdBy: string;
  readonly approvedBy?: string;
  readonly approvedAt?: number;
  /** Référence du prestataire : absente tant qu'aucun paiement réel n'existe. */
  readonly providerReference?: string;
  readonly attempts: number;
  readonly failures: readonly string[];
  readonly requiresApproval: boolean;
}

export interface CreateSettlementBatchInput {
  readonly id: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly itemIds: readonly string[];
  readonly settlementTotalMinor: number;
  readonly deductionsMinor: number;
  readonly createdBy: string;
  readonly createdAt: number;
  /** Au-delà de ce seuil, la validation d'un second acteur est requise. */
  readonly approvalThresholdMinor?: number;
}

export interface SettlementBatchOptions {
  /** Au-delà, quatre yeux obligatoires. */
  readonly approvalThresholdMinor?: number;
}

/**
 * Collection de lots à sécurité forte :
 *  - un item de vente ne peut appartenir qu'à UN seul lot non annulé (jamais payé deux fois) ;
 *  - la devise est unique et déclarée ;
 *  - les transitions d'état sont contrôlées, la transmission n'est jamais un paiement.
 */
export class SettlementBatches {
  private readonly batches = new Map<string, SettlementBatch>();
  private readonly itemToBatch = new Map<string, string>();
  private readonly threshold?: number;

  constructor(options: SettlementBatchOptions = {}) {
    if (options.approvalThresholdMinor !== undefined) {
      assertMinor(options.approvalThresholdMinor, "Seuil d'approbation");
      this.threshold = options.approvalThresholdMinor;
    }
  }

  get(id: string): SettlementBatch | null {
    return this.batches.get(id) ?? null;
  }

  list(): readonly SettlementBatch[] {
    return [...this.batches.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  claimsFor(itemId: string): string | null {
    return this.itemToBatch.get(itemId) ?? null;
  }

  create(input: CreateSettlementBatchInput): SettlementBatch {
    if (this.batches.has(input.id)) throw new RangeError(`Lot déjà existant : ${input.id}`);
    if (!input.id.trim() || !input.sellerId.trim() || !input.createdBy.trim()) throw new RangeError("Lot incomplet");
    const currency = normalizeCode(input.currency);
    assertMinor(input.settlementTotalMinor, "Total du lot");
    assertMinor(input.deductionsMinor, "Retenues");
    if (input.deductionsMinor > input.settlementTotalMinor) throw new RangeError("Retenues supérieures au total du lot");
    const unique = new Set(input.itemIds);
    if (unique.size !== input.itemIds.length) throw new RangeError("Items dupliqués dans le lot");
    for (const itemId of input.itemIds) {
      const existing = this.itemToBatch.get(itemId);
      if (existing && existing !== input.id) throw new RangeError(`Item ${itemId} déjà présent dans le lot ${existing}`);
    }
    const netMinor = input.settlementTotalMinor - input.deductionsMinor;
    const threshold = input.approvalThresholdMinor ?? this.threshold;
    const requiresApproval = threshold !== undefined && netMinor > threshold;
    const batch: SettlementBatch = {
      id: input.id,
      sellerId: input.sellerId,
      currency,
      status: requiresApproval ? "PENDING_APPROVAL" : "APPROVED",
      itemIds: Object.freeze([...input.itemIds]),
      settlementTotalMinor: input.settlementTotalMinor,
      deductionsMinor: input.deductionsMinor,
      netMinor,
      createdAt: input.createdAt,
      createdBy: input.createdBy,
      attempts: 0,
      failures: Object.freeze([]),
      requiresApproval,
    };
    this.batches.set(batch.id, batch);
    for (const itemId of batch.itemIds) this.itemToBatch.set(itemId, batch.id);
    return batch;
  }

  approve(id: string, approver: string, at: number): SettlementBatch {
    const batch = this.mustGet(id);
    if (batch.status !== "PENDING_APPROVAL") throw new RangeError(`Lot ${id} non en attente d'approbation (${batch.status})`);
    if (!approver.trim()) throw new RangeError("Approbateur manquant");
    if (approver === batch.createdBy) throw new RangeError("Validation à quatre yeux : l'approbateur doit être différent du créateur");
    return this.replace({ ...batch, status: "APPROVED", approvedBy: approver, approvedAt: at });
  }

  /** Étape de transmission : trace l'envoi, sans jamais affirmer qu'un paiement a eu lieu. */
  transmit(id: string, at: number): SettlementBatch {
    const batch = this.mustGet(id);
    if (batch.status !== "APPROVED") throw new RangeError(`Lot ${id} non approuvé (${batch.status})`);
    return this.replace({ ...batch, status: "TRANSMITTED", attempts: batch.attempts + 1, approvedAt: batch.approvedAt ?? at });
  }

  markPaid(id: string, providerReference: string, at: number): SettlementBatch {
    const batch = this.mustGet(id);
    if (batch.status !== "TRANSMITTED") throw new RangeError(`Lot ${id} non transmis (${batch.status})`);
    if (!providerReference.trim()) throw new RangeError("Référence prestataire requise pour marquer payé");
    return this.replace({ ...batch, status: "PAID", providerReference, approvedAt: batch.approvedAt ?? at });
  }

  markFailed(id: string, reason: string): SettlementBatch {
    const batch = this.mustGet(id);
    if (batch.status !== "TRANSMITTED") throw new RangeError(`Lot ${id} non transmis (${batch.status})`);
    const next = { ...batch, status: "FAILED" as const, failures: Object.freeze([...batch.failures, reason]) };
    return this.replace(next);
  }

  /** Relance après échec : ne remet jamais un lot payé en circulation. */
  retry(id: string): SettlementBatch {
    const batch = this.mustGet(id);
    if (batch.status !== "FAILED") throw new RangeError(`Lot ${id} non en échec (${batch.status})`);
    return this.replace({ ...batch, status: "APPROVED" });
  }

  cancel(id: string): SettlementBatch {
    const batch = this.mustGet(id);
    if (TERMINAL.has(batch.status)) throw new RangeError(`Lot ${id} déjà terminal (${batch.status})`);
    for (const itemId of batch.itemIds) this.itemToBatch.delete(itemId);
    return this.replace({ ...batch, status: "CANCELLED" });
  }

  private mustGet(id: string): SettlementBatch {
    const batch = this.batches.get(id);
    if (!batch) throw new RangeError(`Lot inconnu : ${id}`);
    return batch;
  }

  private replace(next: SettlementBatch): SettlementBatch {
    this.batches.set(next.id, next);
    return next;
  }

  exportState(): { batches: SettlementBatch[]; itemToBatch: Array<[string, string]> } {
    return {
      batches: [...this.batches.values()].map((b) => ({ ...b, itemIds: [...b.itemIds], failures: [...b.failures] })),
      itemToBatch: [...this.itemToBatch],
    };
  }

  restoreState(data: { batches: readonly SettlementBatch[]; itemToBatch?: readonly (readonly [string, string])[] }): void {
    this.batches.clear();
    this.itemToBatch.clear();
    for (const b of data.batches) {
      const copy: SettlementBatch = { ...b, itemIds: Object.freeze([...b.itemIds]), failures: Object.freeze([...b.failures]) };
      this.batches.set(copy.id, copy);
      if (copy.status !== "CANCELLED") for (const itemId of copy.itemIds) this.itemToBatch.set(itemId, copy.id);
    }
    if (data.itemToBatch) for (const [itemId, batchId] of data.itemToBatch) this.itemToBatch.set(itemId, batchId);
  }
}
