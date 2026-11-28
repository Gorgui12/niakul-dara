/**
 * Règles monétaires du noyau financier.
 *
 * Principes :
 *  - les montants sont des ENTIERS en unité mineure (jamais de flottants pour un calcul critique) ;
 *  - chaque montant est rattaché à une devise explicite, dont le nombre de décimales est déclaré ;
 *  - toute opération non triviale (taux, répartition) passe par BigInt puis revient dans la plage sûre.
 *
 * Ce module ne remplace pas le grand livre : il fournit les primitives de calcul et de contrôle que le
 * ledger, les commissions, les règlements vendeurs et le rapprochement doivent partager.
 */

export interface CurrencySpec {
  /** Code ISO 4217 (3 lettres), normalisé en majuscules. */
  readonly code: string;
  /** Nombre de décimales de l'unité mineure (XOF = 0, EUR = 2). */
  readonly minorUnitDecimals: number;
  readonly symbol?: string;
}

export type MoneyErrorCode =
  | "INVALID_CURRENCY"
  | "INVALID_AMOUNT"
  | "CURRENCY_MISMATCH"
  | "AMOUNT_OVERFLOW"
  | "INVALID_RATE";

export class MoneyError extends Error {
  constructor(
    readonly code: MoneyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MoneyError";
  }
}

/** Devises connues par défaut. XOF/XAF/GNF ont zéro décimale (le « centime » n'existe pas). */
export const DEFAULT_CURRENCIES: readonly CurrencySpec[] = [
  { code: "XOF", minorUnitDecimals: 0, symbol: "FCFA" },
  { code: "XAF", minorUnitDecimals: 0, symbol: "FCFA" },
  { code: "GNF", minorUnitDecimals: 0, symbol: "FG" },
  { code: "GHS", minorUnitDecimals: 2, symbol: "GH₵" },
  { code: "NGN", minorUnitDecimals: 2, symbol: "₦" },
  { code: "EUR", minorUnitDecimals: 2, symbol: "€" },
  { code: "USD", minorUnitDecimals: 2, symbol: "$" },
] as const;

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export class CurrencyRegistry {
  private readonly specs = new Map<string, CurrencySpec>();

  constructor(specs: readonly CurrencySpec[] = DEFAULT_CURRENCIES) {
    for (const spec of specs) this.register(spec);
  }

  register(spec: CurrencySpec): void {
    const code = normalizeCode(spec.code);
    if (!/^[A-Z]{3}$/.test(code)) throw new MoneyError("INVALID_CURRENCY", `Code devise invalide : ${spec.code}`);
    if (!Number.isInteger(spec.minorUnitDecimals) || spec.minorUnitDecimals < 0 || spec.minorUnitDecimals > 4) {
      throw new MoneyError("INVALID_CURRENCY", `Décimales invalides pour ${code} : ${spec.minorUnitDecimals}`);
    }
    this.specs.set(code, Object.freeze({ ...spec, code }));
  }

  has(code: string): boolean {
    return this.specs.has(normalizeCode(code));
  }

  /** Renvoie la spécification ou lève `INVALID_CURRENCY`. Ne devine jamais les décimales. */
  get(code: string): CurrencySpec {
    const spec = this.specs.get(normalizeCode(code));
    if (!spec) throw new MoneyError("INVALID_CURRENCY", `Devise non déclarée : ${code}`);
    return spec;
  }

  codes(): readonly string[] {
    return [...this.specs.keys()];
  }
}

/** Devises par défaut de la plateforme (XOF incluse). */
export const defaultCurrencyRegistry = new CurrencyRegistry(DEFAULT_CURRENCIES);

/** Vérifie qu'un montant est un entier sûr positif ou nul. Lève sinon. */
export function assertMinor(amount: number, label = "Montant"): number {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) {
    throw new MoneyError("INVALID_AMOUNT", `${label} invalide (entier ≥ 0 en unité mineure requis) : ${amount}`);
  }
  return amount;
}

/** Vérifie qu'un montant est un entier sûr STRICTEMENT positif. Lève sinon. */
export function assertPositiveMinor(amount: number, label = "Montant"): number {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new MoneyError("INVALID_AMOUNT", `${label} invalide (entier > 0 en unité mineure requis) : ${amount}`);
  }
  return amount;
}

/** Vérifie qu'un montant est un entier sûr signé (les ajustements peuvent être des avoirs). */
export function assertSignedMinor(amount: number, label = "Montant"): number {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount)) {
    throw new MoneyError("INVALID_AMOUNT", `${label} invalide (entier signé en unité mineure requis) : ${amount}`);
  }
  return amount;
}

/** Vérifie qu'un taux en points de base est un entier dans [0, 10000]. */
export function assertBps(bps: number, label = "Taux"): number {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new MoneyError("INVALID_RATE", `${label} invalide (entier 0–10000 bps requis) : ${bps}`);
  }
  return bps;
}

export function addMinor(a: number, b: number, label = "Somme"): number {
  assertMinor(a, label);
  assertMinor(b, label);
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new MoneyError("AMOUNT_OVERFLOW", `${label} : dépassement d'entier sûr`);
  return sum;
}

/** Différence entière (peut être négative : un solde dû peut devenir un avoir). */
export function subMinor(a: number, b: number, label = "Différence"): number {
  assertMinor(a, label);
  assertMinor(b, label);
  const diff = a - b;
  if (!Number.isSafeInteger(diff)) throw new MoneyError("AMOUNT_OVERFLOW", `${label} : dépassement d'entier sûr`);
  return diff;
}

/**
 * Part entière basse d'un taux en points de base : floor(amount × bps / 10 000).
 * Arrondi vers le bas (convention du grand livre : le reliquat reste à la partie créditée).
 * BigInt garantit l'exactitude même pour de grands montants.
 */
export function mulBpsFloor(amountMinor: number, bps: number): number {
  assertMinor(amountMinor, "Montant");
  assertBps(bps);
  if (amountMinor === 0 || bps === 0) return 0;
  const part = (BigInt(amountMinor) * BigInt(bps)) / 10_000n;
  return Number(part);
}

/** Répartit un montant entier sur des poids entiers SANS perdre d'unité (plus grand reste).
 *  La somme des parts est exactement `totalMinor`. Déterministe (égalités tranchées par l'index). */
export function allocateMinor(totalMinor: number, weights: readonly number[]): number[] {
  assertMinor(totalMinor, "Total");
  if (weights.length === 0) throw new MoneyError("INVALID_AMOUNT", "Répartition sans bénéficiaire");
  let totalWeight = 0;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new MoneyError("INVALID_AMOUNT", `Poids invalide : ${w}`);
    totalWeight += w;
  }
  if (totalWeight <= 0) throw new MoneyError("INVALID_AMOUNT", "Somme des poids nulle : répartition impossible");

  const bigTotal = BigInt(totalMinor);
  const bigWeight = BigInt(totalWeight);
  const shares: number[] = [];
  const remainders: Array<{ index: number; remainder: bigint }> = [];
  let distributed = 0;
  for (let i = 0; i < weights.length; i++) {
    const exact = bigTotal * BigInt(weights[i]!);
    const share = exact / bigWeight;
    shares.push(Number(share));
    distributed += Number(share);
    remainders.push({ index: i, remainder: exact % bigWeight });
  }
  let leftover = totalMinor - distributed;
  remainders.sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  for (let i = 0; i < remainders.length && leftover > 0; i++) {
    const entry = remainders[i]!;
    shares[entry.index] = shares[entry.index]! + 1;
    leftover--;
  }
  return shares;
}

/** Contrôle de devise : lève `CURRENCY_MISMATCH` si les codes diffèrent après normalisation. */
export function assertSameCurrency(a: string, b: string): string {
  const ca = normalizeCode(a);
  const cb = normalizeCode(b);
  if (ca !== cb) throw new MoneyError("CURRENCY_MISMATCH", `Devises incompatibles : ${ca} ≠ ${cb}`);
  return ca;
}

/** Formate un montant en unité mineure pour un affichage contrôlé (XOF sans décimales). */
export function formatMinor(amountMinor: number, spec: CurrencySpec, locale = "fr-FR"): string {
  assertMinor(amountMinor, "Montant");
  const factor = 10n ** BigInt(spec.minorUnitDecimals);
  const big = BigInt(amountMinor);
  const major = big / factor;
  const frac = big % factor;
  const majorNum = Number(major);
  const grouped = Number.isSafeInteger(majorNum) ? new Intl.NumberFormat(locale).format(majorNum) : major.toString();
  const fracStr = spec.minorUnitDecimals > 0 ? `.${frac.toString().padStart(spec.minorUnitDecimals, "0")}` : "";
  const unit = spec.symbol ?? spec.code;
  return `${grouped}${fracStr} ${unit}`;
}
