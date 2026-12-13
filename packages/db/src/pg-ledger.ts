import { ACCOUNTS, LedgerError, type AccountCode, type LedgerTransaction, type Posting, type TransactionInput } from "@nakul/ledger";
import type { Db, SqlDatabase } from "./pg-tx.js";

export interface StoredTransaction {
  id: number;
  idempotencyKey: string;
  currency: string;
  reversesTransactionId: number | null;
}

interface DetailedRow {
  tx_id: string;
  idempotency_key: string;
  currency: string;
  description: string;
  reference: string | null;
  reverses_transaction_id: string | null;
  account: AccountCode | null;
  side: "DEBIT" | "CREDIT" | null;
  amount: string | null;
  owner_id: string | null;
}

const DETAILED_COLS = `t.id::text AS tx_id, t.idempotency_key, t.currency, t.description, t.reference,
  t.reverses_transaction_id::text, p.account, p.side, p.amount::text, p.owner_id`;

/**
 * Ledger PostgreSQL : même contrat que le Ledger en mémoire (idempotence, contre-passation, soldes dérivés).
 * La base impose elle-même les invariants ; la validation côté application ne sert qu'à produire de bonnes erreurs.
 *
 * Les méthodes `*In` opèrent dans une transaction existante : c'est ainsi que la mise à jour d'un agrégat et
 * ses écritures comptables sont validées ensemble ou pas du tout.
 */
export class PgLedger {
  constructor(private readonly db: SqlDatabase) {}

  private validate(input: TransactionInput): void {
    if (input.postings.length < 2) throw new LedgerError("EMPTY", "Une transaction exige au moins deux écritures");
    if (!/^[A-Z]{3}$/.test(input.currency.trim().toUpperCase())) throw new LedgerError("INVALID_CURRENCY", `Devise invalide (code ISO 4217 à 3 lettres requis) : ${input.currency}`);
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

  async findByKeyIn(db: Db, key: string): Promise<StoredTransaction | undefined> {
    const r = await db.query<{ id: string; idempotency_key: string; currency: string; reverses_transaction_id: string | null }>(
      `SELECT id::text, idempotency_key, currency, reverses_transaction_id::text FROM ledger_transactions WHERE idempotency_key = $1`,
      [key],
    );
    const row = r.rows[0];
    return row && { id: Number(row.id), idempotencyKey: row.idempotency_key, currency: row.currency, reversesTransactionId: row.reverses_transaction_id === null ? null : Number(row.reverses_transaction_id) };
  }

  findByKey(key: string): Promise<StoredTransaction | undefined> {
    return this.findByKeyIn(this.db, key);
  }

  /** Reconstruit les transactions complètes (avec écritures) à partir des lignes jointes. */
  private group(rows: readonly DetailedRow[]): LedgerTransaction[] {
    const byId = new Map<string, { row: DetailedRow; postings: Posting[] }>();
    for (const row of rows) {
      let entry = byId.get(row.tx_id);
      if (!entry) {
        entry = { row, postings: [] };
        byId.set(row.tx_id, entry);
      }
      if (row.account !== null && row.side !== null && row.amount !== null) {
        entry.postings.push(Object.freeze({
          account: row.account,
          side: row.side,
          amount: Number(row.amount),
          ...(row.owner_id !== null ? { ownerId: row.owner_id } : {}),
          transactionId: row.tx_id,
        }));
      }
    }
    return [...byId.values()].map(({ row, postings }) => Object.freeze({
      id: row.tx_id,
      idempotencyKey: row.idempotency_key,
      currency: row.currency.trim(),
      description: row.description,
      ...(row.reference !== null ? { reference: row.reference } : {}),
      ...(row.reverses_transaction_id !== null ? { reversesTransactionId: row.reverses_transaction_id } : {}),
      sequence: Number(row.tx_id),
      postings,
    }));
  }

  /** Toutes les transactions, avec leurs écritures (lecture seule), dans l'ordre d'insertion. */
  async listIn(db: Db): Promise<LedgerTransaction[]> {
    const r = await db.query<DetailedRow>(
      `SELECT ${DETAILED_COLS} FROM ledger_transactions t LEFT JOIN ledger_postings p ON p.transaction_id = t.id ORDER BY t.id, p.id`,
    );
    return this.group(r.rows);
  }

  list(): Promise<LedgerTransaction[]> {
    return this.listIn(this.db);
  }

  /** Transaction complète par clé d'idempotence (parité avec `Ledger.findByKey`). */
  async findDetailedIn(db: Db, key: string): Promise<LedgerTransaction | undefined> {
    const r = await db.query<DetailedRow>(
      `SELECT ${DETAILED_COLS} FROM ledger_transactions t LEFT JOIN ledger_postings p ON p.transaction_id = t.id WHERE t.idempotency_key = $1 ORDER BY p.id`,
      [key],
    );
    return this.group(r.rows)[0];
  }

  findDetailed(key: string): Promise<LedgerTransaction | undefined> {
    return this.findDetailedIn(this.db, key);
  }

  async findByIdIn(db: Db, id: number): Promise<LedgerTransaction | undefined> {
    const r = await db.query<DetailedRow>(
      `SELECT ${DETAILED_COLS} FROM ledger_transactions t LEFT JOIN ledger_postings p ON p.transaction_id = t.id WHERE t.id = $1 ORDER BY p.id`,
      [id],
    );
    return this.group(r.rows)[0];
  }

  findById(id: number): Promise<LedgerTransaction | undefined> {
    return this.findByIdIn(this.db, id);
  }

  /** Écriture dans une transaction existante. Idempotent : rejouer la même clé ne crée rien. */
  async postIn(tx: Db, input: TransactionInput, reverses?: number): Promise<{ transaction: StoredTransaction; created: boolean }> {
    const existing = await this.findByKeyIn(tx, input.idempotencyKey);
    if (existing) return { transaction: existing, created: false };
    this.validate(input);
    const currency = input.currency.trim().toUpperCase();
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO ledger_transactions (idempotency_key, currency, description, reference, reverses_transaction_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id::text`,
      [input.idempotencyKey, currency, input.description, input.reference ?? null, reverses ?? null],
    );
    const row = ins.rows[0];
    if (!row) {
      const raced = await this.findByKeyIn(tx, input.idempotencyKey);
      return { transaction: raced!, created: false };
    }
    const id = Number(row.id);
    for (const p of input.postings) {
      await tx.query(`INSERT INTO ledger_postings (transaction_id, account, side, amount, owner_id) VALUES ($1,$2,$3,$4,$5)`, [id, p.account, p.side, p.amount, p.ownerId ?? null]);
    }
    return { transaction: { id, idempotencyKey: input.idempotencyKey, currency, reversesTransactionId: reverses ?? null }, created: true };
  }

  /** Idempotent : rejouer la même clé renvoie la transaction d'origine sans nouvelle écriture. */
  post(input: TransactionInput, reverses?: number): Promise<{ transaction: StoredTransaction; created: boolean }> {
    return this.db.transaction((tx) => this.postIn(tx, input, reverses));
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

  /** Solde dérivé, ventilé par devise quand `currency` est fourni (les devises ne s'additionnent jamais). */
  async balanceIn(db: Db, account: AccountCode, ownerId?: string, currency?: string): Promise<number> {
    const params: unknown[] = [account];
    let sql: string;
    const ownerClause = ownerId === undefined ? "" : (params.push(ownerId), ` AND owner_id = $${params.length}`);
    if (currency === undefined) {
      sql = `SELECT sum(balance)::text AS b FROM ledger_balances WHERE account = $1${ownerClause}`;
    } else {
      params.push(currency.trim().toUpperCase());
      const cur = `$${params.length}`;
      // Recalcule à partir des écritures pour ne jamais mélanger deux devises.
      sql = `SELECT sum(CASE WHEN account IN ('CUSTOMER_FUNDS_HELD','SELLER_PENDING','SELLER_AVAILABLE','PLATFORM_COMMISSION','DELIVERY_REVENUE','REFUND_RESERVE')
                              THEN CASE side WHEN 'CREDIT' THEN amount ELSE -amount END
                              ELSE CASE side WHEN 'DEBIT' THEN amount ELSE -amount END END)::text AS b
             FROM ledger_postings p JOIN ledger_transactions t ON t.id = p.transaction_id
             WHERE p.account = $1 AND t.currency = ${cur}${ownerId === undefined ? "" : ` AND p.owner_id = $2`}`;
    }
    const r = await db.query<{ b: string | null }>(sql, params);
    return Number(r.rows[0]?.b ?? 0);
  }

  balance(account: AccountCode, ownerId?: string, currency?: string): Promise<number> {
    return this.balanceIn(this.db, account, ownerId, currency);
  }

  async isBalancedIn(db: Db): Promise<boolean> {
    const r = await db.query<{ d: string | null; c: string | null }>(
      `SELECT sum(amount) FILTER (WHERE side='DEBIT')::text AS d, sum(amount) FILTER (WHERE side='CREDIT')::text AS c FROM ledger_postings`);
    return (r.rows[0]?.d ?? "0") === (r.rows[0]?.c ?? "0");
  }

  isBalanced(): Promise<boolean> {
    return this.isBalancedIn(this.db);
  }
}

export type { Db };
