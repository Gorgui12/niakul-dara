/** Seau à jetons par clé (IP ou opérateur). Horloge injectée ; mémoire bornée par purge des clés inactives. */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly now: () => number,
    private readonly maxKeys = 10_000,
  ) {}

  /** Retourne 0 si la requête passe, sinon le délai d'attente conseillé en secondes. */
  take(key: string): number {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.at) / 1000) * this.refillPerSecond);
    b.at = t;
    if (this.buckets.size >= this.maxKeys && !this.buckets.has(key)) this.purge(t);
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.max(1, Math.ceil((1 - b.tokens) / this.refillPerSecond));
  }

  private purge(t: number): void {
    for (const [k, b] of this.buckets) if (t - b.at > (this.capacity / this.refillPerSecond) * 1000) this.buckets.delete(k);
    // Si tout est actif, on évince la plus ancienne pour rester borné.
    if (this.buckets.size >= this.maxKeys) this.buckets.delete(this.buckets.keys().next().value as string);
  }
}
