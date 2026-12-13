import { Pool, type PoolClient } from "pg";
import type { SqlDatabase, SqlTransaction } from "./pg-tx.js";

/** Connexion ouverte dans une transaction : requêtes et scripts multi-instructions. */
class PgTransactionConnection implements SqlTransaction {
  constructor(private readonly client: PoolClient) {}

  async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    const result = await this.client.query(sql, params);
    return { rows: result.rows as T[] };
  }

  async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }
}

export interface PgDatabaseOptions {
  /** Taille du pool par instance. Sur Vercel (serverless), garder petit (2-5) et privilégier l'URL poolée. */
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  applicationName?: string;
  /** Force la configuration TLS. Par défaut : activée si l'hôte n'est pas local et sans `sslmode` dans l'URL. */
  ssl?: boolean | { rejectUnauthorized: boolean };
}

/**
 * Adaptateur PostgreSQL réel (node-postgres). Satisfait {@link SqlDatabase}, donc les services de persistance
 * et le runner de migrations fonctionnent sans changement par rapport à PGlite.
 */
export class PgDatabase implements SqlDatabase {
  private readonly pool: Pool;

  constructor(url: string, options: PgDatabaseOptions = {}) {
    if (!url.trim()) throw new Error("PgDatabase : DATABASE_URL manquant");
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("PgDatabase : DATABASE_URL invalide");
    }
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname.endsWith(".local");
    const hasSslMode = parsed.searchParams.has("sslmode");
    const ssl =
      options.ssl !== undefined
        ? options.ssl
        : !isLocal && !hasSslMode
          ? { rejectUnauthorized: false }
          : undefined;
    this.pool = new Pool({
      connectionString: url,
      max: options.max ?? 5,
      idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
      connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
      application_name: options.applicationName ?? "nakul",
      ...(ssl !== undefined ? { ssl } : {}),
    });
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    const result = await this.pool.query(sql, params);
    return { rows: result.rows as T[] };
  }

  /** Exécute un script multi-instructions (utilisé par les migrations). */
  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: SqlTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn(new PgTransactionConnection(client));
      await client.query("COMMIT");
      return out;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Ferme le pool (tests, scripts, arrêt propre). */
  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Fabrique : `const db = createPgDatabase(process.env.DATABASE_URL!)`. */
export function createPgDatabase(url: string, options: PgDatabaseOptions = {}): PgDatabase {
  return new PgDatabase(url, options);
}
