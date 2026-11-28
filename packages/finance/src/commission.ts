/**
 * Règles de commission VERSIONNÉES.
 *
 * Une commission ne doit jamais être recalculée « en direct » avec un taux courant : chaque commande
 * mémorise la règle appliquée (instantané immuable). On peut ainsi expliquer tout montant passé, même
 * après un changement de politique. Le calcul basse consommation réutilise `splitCommission` du ledger
 * (arrondi vers le bas, commission + part vendeur = assiette exacte).
 */
import { splitCommission } from "@nakul/ledger";
import { assertBps, assertMinor, normalizeCode } from "./money.js";

export interface CommissionScope {
  readonly storeId?: string;
  readonly categoryId?: string;
  readonly market?: string;
}

export type CommissionBasis = "ITEM_SUBTOTAL" | "ITEM_PLUS_DELIVERY";

export interface CommissionRule {
  readonly id: string;
  readonly version: number;
  /** Entrée en vigueur (epoch ms). La règle ne s'applique qu'aux commandes postérieures. */
  readonly effectiveFrom: number;
  readonly rateBps: number;
  /** Part fixe, dans la devise déclarée (≥ 0). */
  readonly fixedMinor: number;
  readonly currency: string;
  readonly basis: CommissionBasis;
  /** Portée : {} = règle par défaut. Chaque champ défini doit correspondre au contexte. */
  readonly scope: CommissionScope;
  /** Au-delà de ce montant, une validation à quatre yeux est requise (gouvernance). */
  readonly requiresApprovalAboveMinor?: number;
  readonly note?: string;
}

export interface CommissionContext {
  readonly at: number;
  readonly currency: string;
  readonly storeId?: string;
  readonly categoryId?: string;
  readonly market?: string;
}

/** Instantané de commission attaché à une commande. Immuable, explicable après coup. */
export interface CommissionSnapshot {
  readonly ruleId: string;
  readonly ruleVersion: number;
  readonly rateBps: number;
  readonly fixedMinor: number;
  readonly basis: CommissionBasis;
  readonly currency: string;
  readonly basisMinor: number;
  readonly commissionMinor: number;
  readonly sellerShareMinor: number;
  readonly computedAt: number;
}

function validateRule(rule: CommissionRule): void {
  if (!rule.id || rule.id.trim() === "") throw new RangeError("Règle de commission sans identifiant");
  if (!Number.isInteger(rule.version) || rule.version < 1) throw new RangeError(`Version de règle invalide : ${rule.version}`);
  if (!Number.isFinite(rule.effectiveFrom) || rule.effectiveFrom < 0) throw new RangeError(`Date d'effet invalide : ${rule.effectiveFrom}`);
  assertBps(rule.rateBps);
  assertMinor(rule.fixedMinor, "Part fixe");
  normalizeCode(rule.currency);
  if (rule.basis !== "ITEM_SUBTOTAL" && rule.basis !== "ITEM_PLUS_DELIVERY") throw new RangeError(`Assiette de commission inconnue : ${rule.basis}`);
  if (rule.requiresApprovalAboveMinor !== undefined) assertMinor(rule.requiresApprovalAboveMinor, "Seuil de validation");
}

function specificity(rule: CommissionRule): number {
  let n = 0;
  if (rule.scope.storeId !== undefined) n++;
  if (rule.scope.categoryId !== undefined) n++;
  if (rule.scope.market !== undefined) n++;
  return n;
}

function matches(rule: CommissionRule, ctx: CommissionContext): boolean {
  if (normalizeCode(rule.currency) !== normalizeCode(ctx.currency)) return false;
  if (rule.scope.storeId !== undefined && rule.scope.storeId !== ctx.storeId) return false;
  if (rule.scope.categoryId !== undefined && rule.scope.categoryId !== ctx.categoryId) return false;
  if (rule.scope.market !== undefined && rule.scope.market !== ctx.market) return false;
  return true;
}

/** Assiette effective : livraison incluse ou non selon la règle. */
export function commissionBaseMinor(itemSubtotalMinor: number, deliveryMinor: number, rule: CommissionRule): number {
  assertMinor(itemSubtotalMinor, "Sous-total articles");
  assertMinor(deliveryMinor, "Frais de livraison");
  return rule.basis === "ITEM_PLUS_DELIVERY" ? itemSubtotalMinor + deliveryMinor : itemSubtotalMinor;
}

/** Calcule la commission et la part vendeur d'un instantané, sans jamais dépasser l'assiette. */
export function computeCommission(basisMinor: number, rule: CommissionRule, computedAt: number): CommissionSnapshot {
  validateRule(rule);
  assertMinor(basisMinor, "Assiette");
  const rateCommission = basisMinor > 0 ? splitCommission(basisMinor, rule.rateBps).commission : 0;
  const commissionMinor = Math.min(rateCommission + rule.fixedMinor, basisMinor);
  const snapshot: CommissionSnapshot = {
    ruleId: rule.id,
    ruleVersion: rule.version,
    rateBps: rule.rateBps,
    fixedMinor: rule.fixedMinor,
    basis: rule.basis,
    currency: normalizeCode(rule.currency),
    basisMinor,
    commissionMinor,
    sellerShareMinor: basisMinor - commissionMinor,
    computedAt,
  };
  return Object.freeze(snapshot);
}

/** Registre historique de règles : résout la règle la plus spécifique en vigueur à une date donnée. */
export class CommissionRules {
  private readonly rules: CommissionRule[] = [];

  constructor(rules: readonly CommissionRule[] = []) {
    for (const rule of rules) this.add(rule);
  }

  add(rule: CommissionRule): void {
    validateRule(rule);
    if (this.rules.some((r) => r.id === rule.id && r.version === rule.version)) {
      throw new RangeError(`Règle déjà enregistrée : ${rule.id} v${rule.version}`);
    }
    this.rules.push(Object.freeze({ ...rule, scope: Object.freeze({ ...rule.scope }) }));
  }

  list(): readonly CommissionRule[] {
    return [...this.rules].sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version);
  }

  /** Règle applicable : même devise, portée compatible, en vigueur avant `at`.
   *  Priorité : spécificité décroissante, puis version décroissante, puis date d'effet décroissante. */
  resolve(ctx: CommissionContext): CommissionRule {
    const candidates = this.rules.filter((r) => r.effectiveFrom <= ctx.at && matches(r, ctx));
    if (candidates.length === 0) {
      throw new RangeError(`Aucune règle de commission applicable (devise ${ctx.currency}, date ${ctx.at})`);
    }
    candidates.sort((a, b) => {
      const bySpec = specificity(b) - specificity(a);
      if (bySpec !== 0) return bySpec;
      if (a.version !== b.version) return b.version - a.version;
      return b.effectiveFrom - a.effectiveFrom;
    });
    return candidates[0]!;
  }

  /** Résout la règle puis calcule l'instantané pour une assiette donnée. */
  snapshotFor(basisMinor: number, ctx: CommissionContext): CommissionSnapshot {
    return computeCommission(basisMinor, this.resolve(ctx), ctx.at);
  }
}
