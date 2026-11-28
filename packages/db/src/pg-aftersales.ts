import type { PGlite, Transaction } from "@electric-sql/pglite";
import { GENESIS, digest, verifyChain, type AuditEntry } from "@nakul/operations";

type Db = PGlite | Transaction;

export interface SettlementRow {
  orderId: string;
  sellerId: string;
  currency: string;
  grossMinor: number;
  commissionMinor: number;
}

/** Journal d'audit persistant : même chaîne de hachage que la version mémoire, vérifiable depuis la base. */
export class PgAuditLog {
  constructor(private readonly db: PGlite) {}

  async append(at: number, actor: string, action: string, subject: string, detail = ""): Promise<AuditEntry> {
    return this.db.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('audit_log'))`);
      const last = await tx.query<{ seq: string; hash: string }>(`SELECT seq::text, hash FROM audit_log ORDER BY seq DESC LIMIT 1`);
      const prevHash = last.rows[0]?.hash ?? GENESIS;
      const base = { seq: Number(last.rows[0]?.seq ?? 0) + 1, at, actor, action, subject, detail, prevHash };
      const hash = digest(base);
      await tx.query(`INSERT INTO audit_log (seq, at, actor, action, subject, detail, prev_hash, hash) VALUES ($1, to_timestamp($2::double precision / 1000), $3,$4,$5,$6,$7,$8)`,
        [base.seq, at, actor, action, subject, detail, prevHash, hash]);
      return { ...base, hash };
    });
  }

  async list(): Promise<AuditEntry[]> {
    const r = await this.db.query<{ seq: string; at_ms: string; actor: string; action: string; subject: string; detail: string; prev_hash: string; hash: string }>(
      `SELECT seq::text, round(extract(epoch from at) * 1000)::bigint::text AS at_ms, actor, action, subject, detail, prev_hash, hash FROM audit_log ORDER BY seq`);
    return r.rows.map((x) => ({ seq: Number(x.seq), at: Number(x.at_ms), actor: x.actor, action: x.action, subject: x.subject, detail: x.detail, prevHash: x.prev_hash, hash: x.hash }));
  }

  /** Premier numéro d'entrée corrompu, ou null si la chaîne est intacte. */
  async verify(): Promise<number | null> {
    return verifyChain(await this.list());
  }
}

/** Autorisations de remboursement : le plafond (jamais plus que le payé) est imposé par un trigger. */
export class PgRefundRegistry {
  constructor(private readonly db: PGlite) {}

  async saveSettlement(s: SettlementRow): Promise<void> {
    await this.db.query(
      `INSERT INTO order_settlements (order_id, seller_id, currency, gross, commission) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (order_id) DO NOTHING`,
      [s.orderId, s.sellerId, s.currency, s.grossMinor, s.commissionMinor],
    );
  }

  async allocatedFor(orderId: string): Promise<number> {
    const r = await this.db.query<{ t: string }>(`SELECT coalesce(sum(amount),0)::text AS t FROM refund_allocations WHERE order_id = $1`, [orderId]);
    return Number(r.rows[0]!.t);
  }

  /** Idempotent par clé. Retourne false si le plafond serait dépassé. */
  async allocate(key: string, orderId: string, amountMinor: number): Promise<boolean> {
    try {
      const r = await this.db.query(`INSERT INTO refund_allocations (key, order_id, amount) VALUES ($1,$2,$3) ON CONFLICT (key) DO NOTHING RETURNING key`, [key, orderId, amountMinor]);
      if (r.rows.length > 0) return true;
      const ex = await this.db.query<{ order_id: string; amount: string }>(`SELECT order_id, amount::text FROM refund_allocations WHERE key = $1`, [key]);
      return ex.rows[0]!.order_id === orderId && Number(ex.rows[0]!.amount) === amountMinor;
    } catch (e) {
      if (String((e as Error).message).includes("REFUND_EXCEEDS_ORDER")) return false;
      throw e;
    }
  }
}

export class PgPayoutGate {
  constructor(private readonly db: Db) {}
  async addHold(orderId: string, reason: string): Promise<void> {
    await this.db.query(`INSERT INTO payout_holds (order_id, reason) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [orderId, reason]);
  }
  async removeHold(orderId: string, reason: string): Promise<void> {
    await this.db.query(`DELETE FROM payout_holds WHERE order_id = $1 AND reason = $2`, [orderId, reason]);
  }
  async reasons(orderId: string): Promise<string[]> {
    const r = await this.db.query<{ reason: string }>(`SELECT reason FROM payout_holds WHERE order_id = $1 ORDER BY reason`, [orderId]);
    return r.rows.map((x) => x.reason);
  }
  async canRelease(orderId: string): Promise<boolean> {
    return (await this.reasons(orderId)).length === 0;
  }
}
