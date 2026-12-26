import type { SqlDatabase } from "./pg-tx.js";

/** Port générique d'état sérialisable consommé par les services à état en mémoire. */
export interface StatePort {
  load(): unknown;
  save(state: unknown): void | Promise<void>;
}

export class StateConflictError extends Error {
  constructor(id: string) {
    super(`État concurrent modifié : ${id}`);
    this.name = "StateConflictError";
  }
}

/**
 * Persistance versionnée de l'état d'exécution des services (JSONB + verrou d'enregistrement).
 * Chaque instance sérialise ses propres écritures et vérifie la version attendue : une écriture
 * concurrente d'une autre instance échoue explicitement plutôt que d'écraser silencieusement.
 */
export class PgRuntimeStateStore {
  private readonly versions = new Map<string, number>();
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async load<T>(id: string): Promise<T | null> {
    const r = await this.db.query<{ state: unknown; version: string }>(
      `SELECT state, version FROM runtime_state WHERE id = $1`, [id],
    );
    const row = r.rows[0];
    if (!row) {
      this.versions.delete(id);
      return null;
    }
    this.versions.set(id, Number(row.version));
    return row.state as T;
  }

  save<T>(id: string, state: T): Promise<void> {
    const prev = this.chains.get(id) ?? Promise.resolve();
    const next = prev.then(
      () => this.write(id, state),
      () => this.write(id, state),
    );
    this.chains.set(id, next);
    return next;
  }

  /** Fabrique un `StatePort` à chargement synchrone à partir d'un état déjà préchargé par `load()`. */
  port<T>(id: string, initial: T): StatePort {
    return { load: () => initial, save: (state) => this.save(id, state) };
  }

  private async write<T>(id: string, state: T): Promise<void> {
    const expected = this.versions.get(id);
    const json = JSON.stringify(state);
    const version = await this.db.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [id]);
      const cur = await tx.query<{ version: string }>(
        `SELECT version FROM runtime_state WHERE id = $1`, [id],
      );
      const current = cur.rows[0] ? Number(cur.rows[0].version) : null;
      if (expected !== undefined && current !== expected) throw new StateConflictError(id);
      const next = (current ?? 0) + 1;
      await tx.query(
        `INSERT INTO runtime_state (id, state, version, updated_at_ms) VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, version = EXCLUDED.version, updated_at_ms = EXCLUDED.updated_at_ms`,
        [id, json, next, this.now()],
      );
      return next;
    });
    this.versions.set(id, version);
  }
}

export interface TokenBucketStore {
  take(key: string, capacity: number, refillPerSecond: number, nowMs: number): Promise<number>;
}

/** Seaux à jetons partagés par toutes les instances de l'API via PostgreSQL. */
export class PgRateLimiterStore implements TokenBucketStore {
  private calls = 0;

  constructor(private readonly db: SqlDatabase) {}

  async take(key: string, capacity: number, refillPerSecond: number, nowMs: number): Promise<number> {
    const wait = await this.db.transaction(async (tx) => {
      const r = await tx.query<{ tokens: string; at_ms: string }>(
        `SELECT tokens, at_ms FROM rate_limit_buckets WHERE key = $1 FOR UPDATE`, [key],
      );
      const row = r.rows[0];
      const tokens = row
        ? Math.min(capacity, Number(row.tokens) + ((nowMs - Number(row.at_ms)) / 1000) * refillPerSecond)
        : capacity;
      const allowed = tokens >= 1;
      const remaining = allowed ? tokens - 1 : tokens;
      await tx.query(
        `INSERT INTO rate_limit_buckets (key, tokens, at_ms) VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE SET tokens = EXCLUDED.tokens, at_ms = EXCLUDED.at_ms`,
        [key, remaining, nowMs],
      );
      return allowed ? 0 : Math.max(1, Math.ceil((1 - tokens) / refillPerSecond));
    });
    if (++this.calls % 1000 === 0) void this.purge(nowMs).catch(() => undefined);
    return wait;
  }

  private async purge(nowMs: number): Promise<void> {
    await this.db.query(`DELETE FROM rate_limit_buckets WHERE at_ms < $1`, [nowMs - 86_400_000]);
  }
}
