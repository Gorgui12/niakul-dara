/** Sous-ensemble de connexion accepté par les repositories : une connexion de base ou une transaction ouverte. */
export interface Queryable {
  query<T>(query: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export type Db = Queryable;

/** Connexion de transaction : requêtes + scripts multi-instructions (migrations). */
export interface SqlTransaction extends Queryable {
  exec(query: string): Promise<unknown>;
}

/**
 * Connexion SQL complète utilisée par la couche de persistance. Satisfaite par `PGlite` (tests/dev)
 * et par {@link PgDatabase} (PostgreSQL réel, production). Le driver reste ainsi interchangeable.
 */
export interface SqlDatabase extends Queryable {
  exec(query: string): Promise<unknown>;
  transaction<T>(fn: (tx: SqlTransaction) => Promise<T>): Promise<T>;
}

/** Exécute `fn` dans une transaction atomique (BEGIN/COMMIT/ROLLBACK). */
export function withTransaction<T>(db: SqlDatabase, fn: (tx: SqlTransaction) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
