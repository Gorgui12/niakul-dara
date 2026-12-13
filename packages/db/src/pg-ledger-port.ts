import type { AccountCode, LedgerPort, LedgerTransaction, TransactionInput } from "@nakul/ledger";
import type { PgLedger } from "./pg-ledger.js";

/** Adaptateur PostgreSQL du {@link LedgerPort} : même contrat que le ledger en mémoire. */
export class PgLedgerPort implements LedgerPort {
  constructor(private readonly ledger: PgLedger) {}

  async post(input: TransactionInput): Promise<{ transaction: LedgerTransaction; created: boolean }> {
    const result = await this.ledger.post(input);
    const transaction = await this.ledger.findById(result.transaction.id);
    if (!transaction) throw new Error(`Transaction introuvable après écriture : ${result.transaction.id}`);
    return { transaction, created: result.created };
  }

  async reverse(transactionId: string, idempotencyKey: string, description: string): Promise<LedgerTransaction> {
    const id = Number(transactionId);
    if (!Number.isInteger(id)) throw new Error(`Identifiant de transaction invalide : ${transactionId}`);
    const stored = await this.ledger.reverse(id, idempotencyKey, description);
    const transaction = await this.ledger.findById(stored.id);
    if (!transaction) throw new Error(`Transaction introuvable après contre-passation : ${stored.id}`);
    return transaction;
  }

  async balance(account: AccountCode, ownerId?: string, currency?: string): Promise<number> {
    return this.ledger.balance(account, ownerId, currency);
  }

  async balances(account: AccountCode, ownerId?: string): Promise<ReadonlyMap<string, number>> {
    const transactions = await this.ledger.list();
    const currencies = new Set(transactions.map((t) => t.currency));
    const result = new Map<string, number>();
    for (const currency of currencies) result.set(currency, await this.ledger.balance(account, ownerId, currency));
    return result;
  }

  async isBalanced(): Promise<boolean> {
    return this.ledger.isBalanced();
  }

  async list(): Promise<readonly LedgerTransaction[]> {
    return this.ledger.list();
  }

  async findByKey(idempotencyKey: string): Promise<LedgerTransaction | undefined> {
    return this.ledger.findDetailed(idempotencyKey);
  }
}
