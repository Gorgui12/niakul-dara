import { Ledger, type AccountCode, type LedgerTransaction, type TransactionInput } from "./ledger.js";

/**
 * Port asynchrone du ledger : même contrat que {@link Ledger}, prêt pour une implémentation SQL
 * (`PgLedgerPort`). Le `Ledger` en mémoire reste l'oracle de test via {@link MemoryLedgerPort}.
 */
export interface LedgerPort {
  post(input: TransactionInput): Promise<{ transaction: LedgerTransaction; created: boolean }>;
  reverse(transactionId: string, idempotencyKey: string, description: string): Promise<LedgerTransaction>;
  balance(account: AccountCode, ownerId?: string, currency?: string): Promise<number>;
  balances(account: AccountCode, ownerId?: string): Promise<ReadonlyMap<string, number>>;
  isBalanced(): Promise<boolean>;
  list(): Promise<readonly LedgerTransaction[]>;
  findByKey(idempotencyKey: string): Promise<LedgerTransaction | undefined>;
}

/** Adaptateur mémoire : expose le {@link Ledger} synchrone derrière le port asynchrone. */
export class MemoryLedgerPort implements LedgerPort {
  constructor(readonly ledger: Ledger = new Ledger()) {}

  async post(input: TransactionInput): Promise<{ transaction: LedgerTransaction; created: boolean }> {
    return this.ledger.post(input);
  }

  async reverse(transactionId: string, idempotencyKey: string, description: string): Promise<LedgerTransaction> {
    return this.ledger.reverse(transactionId, idempotencyKey, description);
  }

  async balance(account: AccountCode, ownerId?: string, currency?: string): Promise<number> {
    return this.ledger.balance(account, ownerId, currency);
  }

  async balances(account: AccountCode, ownerId?: string): Promise<ReadonlyMap<string, number>> {
    return this.ledger.balances(account, ownerId);
  }

  async isBalanced(): Promise<boolean> {
    return this.ledger.isBalanced();
  }

  async list(): Promise<readonly LedgerTransaction[]> {
    return this.ledger.list();
  }

  async findByKey(idempotencyKey: string): Promise<LedgerTransaction | undefined> {
    return this.ledger.findByKey(idempotencyKey);
  }
}
