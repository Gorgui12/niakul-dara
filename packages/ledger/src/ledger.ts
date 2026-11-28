/**
 * Ledger en partie double, immuable et idempotent.
 * Source : Blueprint, Partie 2, §4. Implémentation en mémoire (référence du comportement) ;
 * la persistance PostgreSQL devra reproduire ces invariants par contraintes.
 *
 * Invariants :
 *  1. Σ débits = Σ crédits pour chaque transaction.
 *  2. Montants = entiers strictement positifs de l'unité mineure, une seule devise par transaction.
 *  3. Une transaction n'est jamais modifiée ni supprimée : on la contre-passe.
 *  4. Une clé d'idempotence ne produit qu'une seule transaction.
 *  5. Les soldes sont dérivés des écritures, jamais stockés.
 */

export type Side = "DEBIT" | "CREDIT";

export const ACCOUNTS = [
  "PSP_CLEARING",
  "PLATFORM_CASH",
  "CUSTOMER_FUNDS_HELD",
  "SELLER_PENDING",
  "SELLER_AVAILABLE",
  "PLATFORM_COMMISSION",
  "DELIVERY_REVENUE",
  "DELIVERY_COST",
  "REFUND_RESERVE",
  "PSP_FEES",
  "ADJUSTMENTS",
] as const;
export type AccountCode = (typeof ACCOUNTS)[number];

/** Comptes dont le solde « normal » est créditeur (passifs et produits). Les autres sont débiteurs. */
/** Normalise un code devise (trim + majuscules). Le ledger ne devine jamais les décimales : la devise
 *  est une étiquette de compte, la précision relève du noyau financier. */
function normalizeCurrency(currency: string): string {
  return currency.trim().toUpperCase();
}

const CREDIT_NORMAL: ReadonlySet<AccountCode> = new Set([
  "CUSTOMER_FUNDS_HELD",
  "SELLER_PENDING",
  "SELLER_AVAILABLE",
  "PLATFORM_COMMISSION",
  "DELIVERY_REVENUE",
  "REFUND_RESERVE",
]);

export interface PostingInput {
  account: AccountCode;
  side: Side;
  amount: number;
  /** Propriétaire du compte quand il est par vendeur (ex. SELLER_PENDING). */
  ownerId?: string;
}

export interface TransactionInput {
  /** Clé d'idempotence = identifiant de l'événement source (ex. id d'événement PSP). */
  idempotencyKey: string;
  currency: string;
  description: string;
  postings: readonly PostingInput[];
  /** Référence métier (commande, remboursement…). */
  reference?: string;
}

export interface Posting extends PostingInput {
  readonly transactionId: string;
}

export interface LedgerTransaction {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly currency: string;
  readonly description: string;
  readonly reference?: string;
  readonly postings: readonly Posting[];
  /** Si renseigné, cette transaction contre-passe la transaction indiquée. */
  readonly reversesTransactionId?: string;
  readonly sequence: number;
}

export class LedgerError extends Error {
  constructor(
    readonly code:
      | "UNBALANCED"
      | "INVALID_AMOUNT"
      | "EMPTY"
  | "UNKNOWN_ACCOUNT"
  | "INVALID_CURRENCY"
  | "ALREADY_REVERSED"
      | "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

export class Ledger {
  private readonly transactions: LedgerTransaction[] = [];
  private readonly byKey = new Map<string, LedgerTransaction>();
  private readonly byId = new Map<string, LedgerTransaction>();
  private readonly reversed = new Set<string>();

  /**
   * Enregistre une transaction. Idempotent : rejouer la même clé renvoie la transaction d'origine
   * (sans nouvelle écriture), même si le contenu diffère — l'événement source fait foi.
   */
  post(input: TransactionInput): { transaction: LedgerTransaction; created: boolean } {
    const existing = this.byKey.get(input.idempotencyKey);
    if (existing) return { transaction: existing, created: false };
    return { transaction: this.append(input), created: true };
  }

  /** Contre-passe une transaction (écriture inverse). Une transaction ne peut être contre-passée qu'une fois. */
  reverse(transactionId: string, idempotencyKey: string, description: string): LedgerTransaction {
    const already = this.byKey.get(idempotencyKey);
    if (already) return already;
    const original = this.byId.get(transactionId);
    if (!original) throw new LedgerError("NOT_FOUND", `Transaction inconnue : ${transactionId}`);
    if (this.reversed.has(transactionId)) {
      throw new LedgerError("ALREADY_REVERSED", `Transaction déjà contre-passée : ${transactionId}`);
    }
    const tx = this.append(
      {
        idempotencyKey,
        currency: original.currency,
        description,
        ...(original.reference !== undefined ? { reference: original.reference } : {}),
        postings: original.postings.map((p) => ({
          account: p.account,
          amount: p.amount,
          side: p.side === "DEBIT" ? ("CREDIT" as const) : ("DEBIT" as const),
          ...(p.ownerId !== undefined ? { ownerId: p.ownerId } : {}),
        })),
      },
      transactionId,
    );
    this.reversed.add(transactionId);
    return tx;
  }

  /**
   * Solde dérivé, positif dans le sens « normal » du compte.
   * `currency` restreint le calcul à une devise : un solde n'a de sens qu'à devise unique
   * (les montants de devises différentes ne s'additionnent jamais).
   */
  balance(account: AccountCode, ownerId?: string, currency?: string): number {
    const code = currency?.trim().toUpperCase();
    let debit = 0;
    let credit = 0;
    for (const tx of this.transactions) {
      if (currency !== undefined && tx.currency !== code) continue;
      for (const p of tx.postings) {
        if (p.account !== account) continue;
        if (ownerId !== undefined && p.ownerId !== ownerId) continue;
        if (p.side === "DEBIT") debit += p.amount;
        else credit += p.amount;
      }
    }
    return CREDIT_NORMAL.has(account) ? credit - debit : debit - credit;
  }

  /** Soldes d'un compte ventilés par devise : ne jamais agréger des devises différentes. */
  balances(account: AccountCode, ownerId?: string): Map<string, number> {
    const result = new Map<string, number>();
    for (const tx of this.transactions) {
      for (const p of tx.postings) {
        if (p.account !== account) continue;
        if (ownerId !== undefined && p.ownerId !== ownerId) continue;
        const current = result.get(tx.currency) ?? 0;
        const signed = p.side === "DEBIT" ? p.amount : -p.amount;
        result.set(tx.currency, current + signed);
      }
    }
    if (CREDIT_NORMAL.has(account)) {
      for (const [code, value] of result) result.set(code, -value);
    }
    return result;
  }

  /** Vérification globale : somme de tous les débits = somme de tous les crédits. */
  isBalanced(): boolean {
    let debit = 0;
    let credit = 0;
    for (const tx of this.transactions) {
      for (const p of tx.postings) {
        if (p.side === "DEBIT") debit += p.amount;
        else credit += p.amount;
      }
    }
    return debit === credit;
  }

  list(): readonly LedgerTransaction[] {
    return this.transactions;
  }

  /** Retrouve une transaction par sa clé d'idempotence (pour reconstruire le résultat d'un rejeu). */
  findByKey(idempotencyKey: string): LedgerTransaction | undefined {
    return this.byKey.get(idempotencyKey);
  }

  private append(input: TransactionInput, reverses?: string): LedgerTransaction {
    this.validate(input);
    const id = `tx_${this.transactions.length + 1}`;
    const tx: LedgerTransaction = {
      id,
      idempotencyKey: input.idempotencyKey,
      currency: normalizeCurrency(input.currency),
      description: input.description,
      ...(input.reference !== undefined ? { reference: input.reference } : {}),
      ...(reverses !== undefined ? { reversesTransactionId: reverses } : {}),
      sequence: this.transactions.length + 1,
      postings: input.postings.map((p) => Object.freeze({ ...p, transactionId: id })),
    };
    Object.freeze(tx);
    this.transactions.push(tx);
    this.byKey.set(tx.idempotencyKey, tx);
    this.byId.set(tx.id, tx);
    return tx;
  }

  private validate(input: TransactionInput): void {
    if (input.postings.length < 2) {
      throw new LedgerError("EMPTY", "Une transaction exige au moins deux écritures");
    }
    if (!/^[A-Z]{3}$/.test(normalizeCurrency(input.currency))) {
      throw new LedgerError("INVALID_CURRENCY", `Devise invalide (code ISO 4217 à 3 lettres requis) : ${input.currency}`);
    }
    let debit = 0;
    let credit = 0;
    for (const p of input.postings) {
      if (!(ACCOUNTS as readonly string[]).includes(p.account)) {
        throw new LedgerError("UNKNOWN_ACCOUNT", `Compte inconnu : ${p.account}`);
      }
      if (!Number.isSafeInteger(p.amount) || p.amount <= 0) {
        throw new LedgerError("INVALID_AMOUNT", `Montant invalide (entier > 0 requis) : ${p.amount}`);
      }
      if (p.side === "DEBIT") debit += p.amount;
      else credit += p.amount;
    }
    if (debit !== credit) {
      throw new LedgerError("UNBALANCED", `Transaction déséquilibrée : débits ${debit} ≠ crédits ${credit}`);
    }
  }
}
