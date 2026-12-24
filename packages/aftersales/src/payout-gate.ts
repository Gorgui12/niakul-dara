import type { Ledger } from "@nakul/ledger";

/**
 * Verrou de reversement (Blueprint, Partie 2 §3.4 et §4.5) : tant qu'une commande a un retour, un litige ou un
 * écart de réconciliation ouvert, les fonds du vendeur restent « en attente » et ne deviennent pas retirables.
 */
export class PayoutGate {
  private readonly holds = new Map<string, Set<string>>();

  addHold(orderId: string, reason: string): void {
    const set = this.holds.get(orderId) ?? new Set<string>();
    set.add(reason);
    this.holds.set(orderId, set);
  }

  removeHold(orderId: string, reason: string): void {
    const set = this.holds.get(orderId);
    if (!set) return;
    set.delete(reason);
    if (set.size === 0) this.holds.delete(orderId);
  }

  reasons(orderId: string): string[] {
    return [...(this.holds.get(orderId) ?? [])];
  }

  exportState(): Array<[string, string[]]> {
    return [...this.holds].map(([k, v]) => [k, [...v]]);
  }

  restoreState(entries: readonly (readonly [string, readonly string[]])[]): void {
    this.holds.clear();
    for (const [orderId, reasons] of entries) this.holds.set(orderId, new Set(reasons));
  }

  canRelease(orderId: string): boolean {
    return this.reasons(orderId).length === 0;
  }
}

/** Gèle les commandes en écart de réconciliation (rapport de payments.reconcile). */
export function holdForReconciliation(gate: PayoutGate, blockedOrderIds: readonly string[]): void {
  for (const orderId of blockedOrderIds) gate.addHold(orderId, "reconciliation");
}

export type ReleaseResult =
  | { released: true; created: boolean }
  | { released: false; reason: "ON_HOLD"; holds: string[] }
  | { released: false; reason: "INSUFFICIENT_PENDING" };

export interface ReleaseInput {
  orderId: string;
  sellerId: string;
  amountMinor: number;
  currency: string;
  /** Clé d'idempotence du virement (défaut `release:${orderId}`). Renseigner une clé propre au colis
   *  quand une commande contient plusieurs colis : chaque colis libère sa part une seule fois. */
  releaseKey?: string;
}

/**
 * Libère les fonds du vendeur (en attente → disponibles) à la fin du délai de rétractation,
 * sauf si un verrou est actif. Idempotent par commande.
 */
export function releaseFunds(ledger: Ledger, gate: PayoutGate, input: ReleaseInput): ReleaseResult {
  const key = input.releaseKey ?? `release:${input.orderId}`;
  const existing = ledger.findByKey(key);
  if (existing) return { released: true, created: false };
  if (!gate.canRelease(input.orderId)) {
    return { released: false, reason: "ON_HOLD", holds: gate.reasons(input.orderId) };
  }
  if (ledger.balance("SELLER_PENDING", input.sellerId) < input.amountMinor) {
    return { released: false, reason: "INSUFFICIENT_PENDING" };
  }
  ledger.post({
    idempotencyKey: key,
    currency: input.currency,
    description: "Délai de rétractation écoulé : fonds disponibles",
    reference: input.orderId,
    postings: [
      { account: "SELLER_PENDING", side: "DEBIT", amount: input.amountMinor, ownerId: input.sellerId },
      { account: "SELLER_AVAILABLE", side: "CREDIT", amount: input.amountMinor, ownerId: input.sellerId },
    ],
  });
  return { released: true, created: true };
}
