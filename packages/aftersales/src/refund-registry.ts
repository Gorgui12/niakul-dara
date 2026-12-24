/**
 * Registre des remboursements autorisés par commande : empêche de rembourser plus que le montant payé,
 * même si un retour ET un litige portent sur la même commande. Idempotent par clé.
 */
export class RefundRegistry {
  private readonly byKey = new Map<string, { orderId: string; amountMinor: number }>();

  allocatedFor(orderId: string): number {
    let total = 0;
    for (const a of this.byKey.values()) if (a.orderId === orderId) total += a.amountMinor;
    return total;
  }

  /** Une allocation existe-t-elle déjà pour cette clé (permet de rejouer sans recompter au plafond) ? */
  has(key: string): boolean {
    return this.byKey.has(key);
  }

  /** Autorise `amountMinor` ; rejoue sans effet si la clé existe. Retourne false si le plafond serait dépassé. */
  allocate(key: string, orderId: string, amountMinor: number, grossMinor: number): boolean {
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new RangeError("Montant invalide");
    const existing = this.byKey.get(key);
    if (existing) return existing.amountMinor === amountMinor && existing.orderId === orderId;
    if (this.allocatedFor(orderId) + amountMinor > grossMinor) return false;
    this.byKey.set(key, { orderId, amountMinor });
    return true;
  }

  exportState(): Array<[string, { orderId: string; amountMinor: number }]> {
    return [...this.byKey].map(([k, v]) => [k, { ...v }]);
  }

  restoreState(entries: readonly (readonly [string, { orderId: string; amountMinor: number }])[]): void {
    this.byKey.clear();
    for (const [key, v] of entries) this.byKey.set(key, { ...v });
  }
}
