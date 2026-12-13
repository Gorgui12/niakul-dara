import {
  fail,
  holdKeyForReturn,
  type Failure,
  type ReturnActor,
  type ReturnConfig,
  type ReturnRecord,
  type ReturnRequestInput,
  type ReturnResult,
  type ReturnState,
  type SettlementInfo,
} from "@nakul/aftersales";
import type { PgLedger } from "./pg-ledger.js";
import type { PgPayoutGate, PgRefundRegistry } from "./pg-aftersales.js";
import { reserveRefundIn } from "./pg-refund-reserve.js";
import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

export type SettlementsLookup = (db: Db, orderId: string) => Promise<SettlementInfo | undefined>;

export async function settlementFromTable(db: Db, orderId: string): Promise<SettlementInfo | undefined> {
  const r = await db.query<{ order_id: string; seller_id: string; currency: string; gross: string; commission: string }>(
    `SELECT order_id, seller_id, currency, gross::text, commission::text FROM order_settlements WHERE order_id = $1`, [orderId]);
  const row = r.rows[0];
  return row && { orderId: row.order_id, sellerId: row.seller_id, currency: row.currency.trim(), grossMinor: Number(row.gross), commissionMinor: Number(row.commission) };
}

interface ReturnRow {
  id: string;
  order_id: string;
  state: ReturnState;
  reason: string;
  refundable: string;
  refund: string | null;
  requested_at_ms: string;
  state_changed_at_ms: string;
}

function toRecord(row: ReturnRow, history: ReturnRecord["history"]): ReturnRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    state: row.state,
    reason: row.reason,
    refundableMinor: Number(row.refundable),
    refundMinor: row.refund === null ? null : Number(row.refund),
    requestedAt: Number(row.requested_at_ms),
    stateChangedAt: Number(row.state_changed_at_ms),
    history,
  };
}

/** Service de retours PostgreSQL : mêmes règles et transitions que {@link ReturnService} en mémoire. */
export class PgReturnService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly ledger: PgLedger,
    private readonly gate: PgPayoutGate,
    private readonly registry: PgRefundRegistry,
    private readonly cfg: ReturnConfig,
    private readonly now: () => number,
    private readonly settlements: SettlementsLookup = settlementFromTable,
  ) {}

  private async historyIn(tx: Db, id: string): Promise<ReturnRecord["history"]> {
    const r = await tx.query<{ state: ReturnState; at_ms: string; actor: ReturnActor; note: string | null }>(
      `SELECT state, round(extract(epoch from at) * 1000)::bigint::text AS at_ms, actor, note FROM return_events WHERE return_id = $1 ORDER BY id`, [id]);
    return r.rows.map((x) => ({ state: x.state, at: Number(x.at_ms), actor: x.actor, ...(x.note !== null ? { note: x.note } : {}) }));
  }

  private async loadIn(tx: Db, id: string): Promise<ReturnRecord | Failure> {
    const r = await tx.query<ReturnRow>(
      `SELECT id, order_id, state, reason, refundable::text, refund::text,
              round(extract(epoch from requested_at) * 1000)::bigint::text AS requested_at_ms,
              round(extract(epoch from state_changed_at) * 1000)::bigint::text AS state_changed_at_ms
       FROM returns WHERE id = $1`, [id]);
    const row = r.rows[0];
    if (!row) return fail("UNKNOWN", "Retour inconnu");
    return toRecord(row, await this.historyIn(tx, id));
  }

  private async moveIn(tx: Db, r: ReturnRecord, state: ReturnState, actor: ReturnActor, note?: string): Promise<void> {
    const at = this.now();
    r.state = state;
    r.stateChangedAt = at;
    r.history.push({ state, at, actor, ...(note !== undefined ? { note } : {}) });
    await tx.query(
      `UPDATE returns SET state = $2, refund = $3, state_changed_at = to_timestamp($4::double precision / 1000) WHERE id = $1`,
      [r.id, state, r.refundMinor, at]);
    await tx.query(`INSERT INTO return_events (return_id, state, actor, note, at) VALUES ($1,$2,$3,$4, to_timestamp($5::double precision / 1000))`,
      [r.id, state, actor, note ?? null, at]);
  }

  async get(id: string): Promise<ReturnRecord | undefined> {
    const res = await this.loadIn(this.db, id);
    return "ok" in res ? undefined : res;
  }

  request(input: ReturnRequestInput, actor: ReturnActor): Promise<ReturnResult> {
    return withTransaction(this.db, async (tx) => {
      if (actor !== "CUSTOMER") return fail("NOT_ALLOWED", "Seul le client demande un retour");
      const existing = await this.loadIn(tx, input.returnId);
      if (!("ok" in existing)) return { ok: true, record: existing };
      if (!input.reason.trim()) return fail("INVALID_INPUT", "Motif obligatoire");
      if (!Number.isSafeInteger(input.refundableMinor) || input.refundableMinor <= 0) return fail("INVALID_INPUT", "Montant remboursable invalide");
      if (input.nonReturnable) return fail("NOT_RETURNABLE", "Article non retournable");
      const s = await this.settlements(tx, input.orderId);
      if (!s) return fail("UNKNOWN", "Commande inconnue");
      if (input.refundableMinor > s.grossMinor) return fail("REFUND_EXCEEDS_ORDER", "Montant supérieur à la commande");
      const now = this.now();
      if (now > input.deliveredAt + this.cfg.returnWindowMs) return fail("WINDOW_EXPIRED", "Délai de retour dépassé");

      await tx.query(
        `INSERT INTO returns (id, order_id, state, reason, refundable, refund, requested_at, state_changed_at)
         VALUES ($1,$2,'REQUESTED',$3,$4,NULL, to_timestamp($5::double precision / 1000), to_timestamp($5::double precision / 1000))`,
        [input.returnId, input.orderId, input.reason, input.refundableMinor, now]);
      await tx.query(`INSERT INTO return_events (return_id, state, actor, at) VALUES ($1,'REQUESTED',$2, to_timestamp($3::double precision / 1000))`,
        [input.returnId, actor, now]);
      await this.gate.addHoldIn(tx, input.orderId, holdKeyForReturn(input.returnId));
      const record = await this.loadIn(tx, input.returnId);
      return { ok: true, record: record as ReturnRecord };
    });
  }

  decide(id: string, actor: ReturnActor, approve: boolean, note?: string): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (actor !== "SELLER" && actor !== "OPERATOR") return fail("NOT_ALLOWED", "Décision réservée au vendeur ou à l'opérateur");
      if (r.state !== "REQUESTED") return fail("INVALID_STATE", `État ${r.state}`);
      if (!approve && !note?.trim()) return fail("INVALID_INPUT", "Un refus doit être motivé");
      await this.moveIn(tx, r, approve ? "APPROVED" : "REJECTED", actor, note);
      return { ok: true, record: r };
    });
  }

  markShipped(id: string, actor: ReturnActor): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (actor !== "CARRIER" && actor !== "SYSTEM") return fail("NOT_ALLOWED", "Suivi transporteur uniquement");
      if (r.state !== "APPROVED") return fail("INVALID_STATE", `État ${r.state}`);
      await this.moveIn(tx, r, "IN_TRANSIT", actor);
      return { ok: true, record: r };
    });
  }

  markReceived(id: string, actor: ReturnActor): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (actor !== "CARRIER" && actor !== "SYSTEM") return fail("NOT_ALLOWED", "Suivi transporteur uniquement");
      if (r.state !== "IN_TRANSIT") return fail("INVALID_STATE", `État ${r.state}`);
      await this.moveIn(tx, r, "RECEIVED", actor);
      return { ok: true, record: r };
    });
  }

  inspect(
    id: string,
    actor: ReturnActor,
    outcome: { kind: "FULL" } | { kind: "PARTIAL"; refundMinor: number; note: string } | { kind: "REFUSED"; note: string },
  ): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (actor !== "SELLER" && actor !== "OPERATOR") return fail("NOT_ALLOWED", "Inspection réservée au vendeur ou à l'opérateur");
      if (r.state !== "RECEIVED") return fail("INVALID_STATE", `État ${r.state}`);
      if (outcome.kind === "REFUSED") {
        if (!outcome.note.trim()) return fail("INVALID_INPUT", "Un refus doit être motivé");
        await this.moveIn(tx, r, "REFUSED", actor, outcome.note);
        return { ok: true, record: r };
      }
      if (outcome.kind === "PARTIAL") {
        if (!outcome.note.trim()) return fail("INVALID_INPUT", "Un remboursement partiel doit être motivé");
        if (!Number.isSafeInteger(outcome.refundMinor) || outcome.refundMinor <= 0) return fail("INVALID_INPUT", "Montant invalide");
        if (outcome.refundMinor >= r.refundableMinor) return fail("INVALID_INPUT", "Un remboursement partiel doit être inférieur au total");
        r.refundMinor = outcome.refundMinor;
        await this.moveIn(tx, r, "ACCEPTED", actor, outcome.note);
        return { ok: true, record: r };
      }
      r.refundMinor = r.refundableMinor;
      await this.moveIn(tx, r, "ACCEPTED", actor);
      return { ok: true, record: r };
    });
  }

  autoAcceptIfSellerSilent(id: string): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.state !== "RECEIVED") return fail("INVALID_STATE", `État ${r.state}`);
      if (this.now() < r.stateChangedAt + this.cfg.inspectionWindowMs) return fail("INVALID_STATE", "Délai d'inspection non écoulé");
      r.refundMinor = r.refundableMinor;
      await this.moveIn(tx, r, "ACCEPTED", "SYSTEM", "Vendeur silencieux : acceptation automatique");
      return { ok: true, record: r };
    });
  }

  startRefund(id: string): Promise<({ ok: true; record: ReturnRecord; amountMinor: number } | Failure)> {
    return withTransaction(this.db, async (tx) => {
      const loaded = await this.loadIn(tx, id);
      if ("ok" in loaded) return loaded;
      const r = loaded;
      if (r.state === "REFUND_PENDING" && r.refundMinor) return { ok: true, record: r, amountMinor: r.refundMinor };
      if (r.state !== "ACCEPTED" || !r.refundMinor) return fail("INVALID_STATE", `État ${r.state}`);
      const s = await this.settlements(tx, r.orderId);
      if (!s) return fail("UNKNOWN", "Commande inconnue");
      if (!(await this.registry.allocateIn(tx, `return:${r.id}`, r.orderId, r.refundMinor)))
        return fail("REFUND_EXCEEDS_ORDER", "Remboursements cumulés supérieurs au montant payé");
      const reserve = await reserveRefundIn(this.ledger, tx, `return:${r.id}`, s, r.refundMinor);
      if (reserve.kind === "SELLER_BALANCE_INSUFFICIENT")
        return fail("SELLER_RECOVERY_REQUIRED", `Solde vendeur insuffisant (manque ${reserve.shortfallMinor}) : recouvrement humain`);
      await this.moveIn(tx, r, "REFUND_PENDING", "SYSTEM");
      return { ok: true, record: r, amountMinor: r.refundMinor };
    });
  }

  confirmRefunded(id: string): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.state === "REFUNDED") return { ok: true, record: r };
      if (r.state !== "REFUND_PENDING") return fail("INVALID_STATE", `État ${r.state}`);
      await this.gate.removeHoldIn(tx, r.orderId, holdKeyForReturn(r.id));
      await this.moveIn(tx, r, "REFUNDED", "SYSTEM");
      return { ok: true, record: r };
    });
  }

  escalate(id: string, actor: ReturnActor): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (actor !== "CUSTOMER") return fail("NOT_ALLOWED", "Seul le client escalade");
      if (r.state !== "REJECTED" && r.state !== "REFUSED") return fail("INVALID_STATE", `État ${r.state}`);
      if (this.now() > r.stateChangedAt + this.cfg.escalationWindowMs) return fail("WINDOW_EXPIRED", "Délai d'escalade dépassé");
      await this.moveIn(tx, r, "DISPUTED", actor);
      return { ok: true, record: r };
    });
  }

  closeUncontested(id: string): Promise<ReturnResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.state === "CLOSED") return { ok: true, record: r };
      if (r.state !== "REJECTED" && r.state !== "REFUSED") return fail("INVALID_STATE", `État ${r.state}`);
      if (this.now() < r.stateChangedAt + this.cfg.escalationWindowMs) return fail("INVALID_STATE", "Délai d'escalade en cours");
      await this.gate.removeHoldIn(tx, r.orderId, holdKeyForReturn(r.id));
      await this.moveIn(tx, r, "CLOSED", "SYSTEM");
      return { ok: true, record: r };
    });
  }

  private mutate(id: string, fn: (tx: Db, r: ReturnRecord) => Promise<ReturnResult>): Promise<ReturnResult> {
    return withTransaction(this.db, async (tx) => {
      const loaded = await this.loadIn(tx, id);
      if ("ok" in loaded) return loaded;
      return fn(tx, loaded);
    });
  }
}
