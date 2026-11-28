import type { PGlite, Transaction } from "@electric-sql/pglite";
import { ACCOUNTS, LedgerError, type AccountCode, type TransactionInput } from "@nakul/ledger";

type Db = PGlite | Transaction;

export interface StoredTransaction {
  id: number;
  idempotencyKey: string;
  currency: string;
  reversesTransactionId: number | null;
}

/**
 * Ledger PostgreSQL : même contrat que le Ledger en mémoire (idempotence, contre-passation, soldes dérivés).
 * La base impose elle-même les invariants ; la validation côté application ne sert qu'à produire de bonnes erreurs.
 */
export class PgLedger {
  constructor(private readonly db: PGlite) {}

  private validate(input: TransactionInput): void {
    if (input.postings.length < 2) throw new LedgerError("EMPTY", "Une transaction exige au moins deux écritures");
    let d = 0;
    let c = 0;
    for (const p of input.postings) {
      if (!(ACCOUNTS as readonly string[]).includes(p.account)) throw new LedgerError("UNKNOWN_ACCOUNT", `Compte inconnu : ${p.account}`);
      if (!Number.isSafeInteger(p.amount) || p.amount <= 0) throw new LedgerError("INVALID_AMOUNT", `Montant invalide : ${p.amount}`);
      if (p.side === "DEBIT") d += p.amount;
      else c += p.amount;
    }
    if (d !== c) throw new LedgerError("UNBALANCED", `Transaction déséquilibrée : débits ${d} ≠ crédits ${c}`);
  }

  private async findByKeyOn(db: Db, key: string): Promise<StoredTransaction | undefined> {
    const r = await db.query<{ id: string; idempotency_key: string; currency: string; reverses_transaction_id: string | null }>(
      `SELECT id::text, idempotency_key, currency, reverses_transaction_id::text FROM ledger_transactions WHERE idempotency_key = $1`,
      [key],
    );
    const row = r.rows[0];
    return row && { id: Number(row.id), idempotencyKey: row.idempotency_key, currency: row.currency, reversesTransactionId: row.reverses_transaction_id === null ? null : Number(row.reverses_transaction_id) };
  }

  findByKey(key: string): Promise<StoredTransaction | undefined> {
    return this.findByKeyOn(this.db, key);
  }

  /** Idempotent : rejouer la même clé renvoie la transaction d'origine sans nouvelle écriture. */
  async post(input: TransactionInput, reverses?: number): Promise<{ transaction: StoredTransaction; created: boolean }> {
    this.validate(input);
    return this.db.transaction(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO ledger_transactions (idempotency_key, currency, description, reference, reverses_transaction_id)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id::text`,
        [input.idempotencyKey, input.currency, input.description, input.reference ?? null, reverses ?? null],
      );
      const row = ins.rows[0];
      if (!row) {
        const existing = await this.findByKeyOn(tx, input.idempotencyKey);
        return { transaction: existing!, created: false };
      }
      const id = Number(row.id);
      for (const p of input.postings) {
        await tx.query(`INSERT INTO ledger_postings (transaction_id, account, side, amount, owner_id) VALUES ($1,$2,$3,$4,$5)`, [id, p.account, p.side, p.amount, p.ownerId ?? null]);
      }
      return { transaction: { id, idempotencyKey: input.idempotencyKey, currency: input.currency, reversesTransactionId: reverses ?? null }, created: true };
    });
  }

  /** Contre-passe une transaction : écriture miroir. Une seule fois par transaction (index unique en base). */
  async reverse(transactionId: number, idempotencyKey: string, description: string): Promise<StoredTransaction> {
    const already = await this.findByKey(idempotencyKey);
    if (already) return already;
    const orig = await this.db.query<{ currency: string; reference: string | null }>(`SELECT currency, reference FROM ledger_transactions WHERE id = $1`, [transactionId]);
    const o = orig.rows[0];
    if (!o) throw new LedgerError("NOT_FOUND", `Transaction inconnue : ${transactionId}`);
    const posts = await this.db.query<{ account: AccountCode; side: "DEBIT" | "CREDIT"; amount: string; owner_id: string | null }>(
      `SELECT account, side, amount::text, owner_id FROM ledger_postings WHERE transaction_id = $1 ORDER BY id`, [transactionId]);
    try {
      const { transaction } = await this.post(
        {
          idempotencyKey,
          currency: o.currency,
          description,
          ...(o.reference !== null ? { reference: o.reference } : {}),
          postings: posts.rows.map((p) => ({ account: p.account, amount: Number(p.amount), side: p.side === "DEBIT" ? "CREDIT" : "DEBIT", ...(p.owner_id !== null ? { ownerId: p.owner_id } : {}) })),
        },
        transactionId,
      );
      return transaction;
    } catch (e) {
      if (String((e as Error).message).includes("ledger_one_reversal_per_tx")) throw new LedgerError("ALREADY_REVERSED", `Transaction déjà contre-passée : ${transactionId}`);
      throw e;
    }
  }

  async balance(account: AccountCode, ownerId?: string): Promise<number> {
    const r = ownerId === undefined
      ? await this.db.query<{ b: string | null }>(`SELECT sum(balance)::text AS b FROM ledger_balances WHERE account = $1`, [account])
      : await this.db.query<{ b: string | null }>(`SELECT sum(balance)::text AS b FROM ledger_balances WHERE account = $1 AND owner_id = $2`, [account, ownerId]);
    return Number(r.rows[0]?.b ?? 0);
  }

  async isBalanced(): Promise<boolean> {
    const r = await this.db.query<{ d: string | null; c: string | null }>(
      `SELECT sum(amount) FILTER (WHERE side='DEBIT')::text AS d, sum(amount) FILTER (WHERE side='CREDIT')::text AS c FROM ledger_postings`);
    return (r.rows[0]?.d ?? "0") === (r.rows[0]?.c ?? "0");
  }
}
