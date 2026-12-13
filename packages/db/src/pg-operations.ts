import {
  DEFAULT_OPS_CONFIG,
  type CaseRecord,
  type CaseResult,
  type CaseSource,
  type CaseStatus,
  type IngestInput,
  type OpsConfig,
  type Operator,
  type Role,
  type Severity,
} from "@nakul/operations";
import { PgAuditLog } from "./pg-aftersales.js";
import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

const BASE_SEVERITY: Record<string, Severity> = {
  AMOUNT_MISMATCH: "P1",
  CURRENCY_MISMATCH: "P1",
  REFUND_AFTER_RELEASE: "P1",
  REFUND_EXCEEDS_PAYMENT: "P1",
  DISPUTE_OPENED: "P1",
  SELLER_RECOVERY_REQUIRED: "P1",
  LATE_SUCCESS_AFTER_EXPIRY: "P2",
  CONFLICTING_EVENT: "P2",
  NOTIFICATION_NOT_CONFIRMED: "P2",
  UNKNOWN_PAYMENT: "P2",
  DELIVERY_PROOF_MISSING: "P2",
  DELIVERY_CODE_INVALID: "P2",
  CONFLICTING_TRACKING: "P2",
  TRANSITION_REFUSED: "P3",
  UNKNOWN_SHIPMENT: "P3",
  RECONCILIATION_GAP: "P1",
  SECURITY_REPORT: "P1",
  MANUAL_ESCALATION: "P2",
};

const HANDLERS: Record<CaseSource, readonly Role[]> = {
  PAYMENT: ["FINANCE", "ADMIN"],
  RECONCILIATION: ["FINANCE", "ADMIN"],
  MANUAL: ["SUPPORT", "FINANCE", "ADMIN"],
  RECOVERY: ["FINANCE", "ADMIN"],
  SHIPMENT: ["SUPPORT", "ADMIN"],
  RETURN: ["SUPPORT", "ADMIN"],
  DISPUTE: ["SUPPORT", "FINANCE", "ADMIN"],
};

const rankSev: Record<Severity, number> = { P1: 0, P2: 1, P3: 2 };
const bump = (s: Severity): Severity => (s === "P3" ? "P2" : "P1");
const fail = (code: "UNKNOWN" | "NOT_ALLOWED" | "ALREADY_ASSIGNED" | "INVALID_STATE" | "INVALID_INPUT" | "SAME_PERSON" | "NOT_ASSIGNEE", message: string): CaseResult => ({ ok: false, code, message });

interface CaseRow {
  id: string;
  source: CaseSource;
  kind: string;
  detail: string;
  order_id: string | null;
  amount_at_stake: string;
  severity: Severity;
  status: CaseStatus;
  assignee: string | null;
  created_at_ms: string;
  due_at_ms: string;
  sla_ms: string;
  escalation_level: number;
  resolution_code: string | null;
  resolution_note: string | null;
  resolved_by: string | null;
  approved_by: string | null;
  resolved_at_ms: string | null;
}

const CASE_COLS = `id, source, kind, detail, order_id, amount_at_stake::text, severity, status, assignee,
  round(extract(epoch from created_at) * 1000)::bigint::text AS created_at_ms,
  round(extract(epoch from due_at) * 1000)::bigint::text AS due_at_ms,
  sla_ms::text, escalation_level, resolution_code, resolution_note, resolved_by, approved_by,
  round(extract(epoch from resolved_at) * 1000)::bigint::text AS resolved_at_ms`;

function toRecord(row: CaseRow): CaseRecord {
  return {
    id: row.id,
    source: row.source,
    kind: row.kind,
    detail: row.detail,
    orderId: row.order_id,
    amountAtStakeMinor: Number(row.amount_at_stake),
    severity: row.severity,
    status: row.status,
    assignee: row.assignee,
    createdAt: Number(row.created_at_ms),
    dueAt: Number(row.due_at_ms),
    slaMs: Number(row.sla_ms),
    escalationLevel: row.escalation_level,
    resolution:
      row.resolution_code === null
        ? null
        : {
            code: row.resolution_code,
            note: row.resolution_note ?? "",
            by: row.resolved_by ?? "",
            at: row.resolved_at_ms === null ? 0 : Number(row.resolved_at_ms),
            approvedBy: row.approved_by,
          },
  };
}

/** Centre d'opérations PostgreSQL : cas persistants, collisions d'ingestion = retour de l'existant, audit atomique. */
export class PgOperationsCenter {
  readonly audit: PgAuditLog;

  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => number,
    private readonly cfg: OpsConfig = DEFAULT_OPS_CONFIG,
  ) {
    this.audit = new PgAuditLog(db);
  }

  private async loadIn(tx: Db, id: string): Promise<CaseRecord | undefined> {
    const r = await tx.query<CaseRow>(`SELECT ${CASE_COLS} FROM ops_cases WHERE id = $1`, [id]);
    return r.rows[0] ? toRecord(r.rows[0]) : undefined;
  }

  async get(id: string): Promise<CaseRecord | undefined> {
    return this.loadIn(this.db, id);
  }

  async ingest(input: IngestInput): Promise<CaseRecord> {
    const id = `${input.source}:${input.sourceId}`;
    return withTransaction(this.db, async (tx) => {
      const existing = await this.loadIn(tx, id);
      if (existing) return existing;
      const amount = input.amountAtStakeMinor ?? 0;
      let severity: Severity = BASE_SEVERITY[input.kind] ?? "P2";
      if (amount >= this.cfg.p1AmountMinor) severity = "P1";
      const at = this.now();
      await tx.query(
        `INSERT INTO ops_cases (id, source, kind, detail, order_id, amount_at_stake, severity, status, created_at, due_at, sla_ms)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN', to_timestamp($8::double precision / 1000), to_timestamp($9::double precision / 1000), $10)`,
        [id, input.source, input.kind, input.detail, input.orderId ?? null, amount, severity, at, at + this.cfg.slaMs[severity], this.cfg.slaMs[severity]]);
      await this.audit.appendIn(tx, at, "system", "CASE_OPENED", id, `${input.kind} ${severity}`);
      return (await this.loadIn(tx, id))!;
    });
  }

  async openRecovery(input: { orderId: string; sellerId: string; shortfallMinor: number; reference: string }): Promise<CaseRecord> {
    return this.ingest({
      source: "RECOVERY",
      sourceId: input.reference,
      kind: "SELLER_RECOVERY_REQUIRED",
      detail: `Vendeur ${input.sellerId} : ${input.shortfallMinor} à recouvrer pour la commande ${input.orderId}`,
      orderId: input.orderId,
      amountAtStakeMinor: input.shortfallMinor,
    });
  }

  private canHandle(op: Operator, r: CaseRecord): boolean {
    return HANDLERS[r.source].includes(op.role);
  }

  private mutate(id: string, fn: (tx: Db, r: CaseRecord) => Promise<CaseResult>): Promise<CaseResult> {
    return withTransaction(this.db, async (tx) => {
      const r = await this.loadIn(tx, id);
      if (!r) return fail("UNKNOWN", "Cas inconnu");
      return fn(tx, r);
    });
  }

  claim(id: string, op: Operator): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (!this.canHandle(op, r)) return fail("NOT_ALLOWED", `Le rôle ${op.role} ne traite pas les cas ${r.source}`);
      if (r.status === "RESOLVED" || r.status === "PENDING_APPROVAL") return fail("INVALID_STATE", `État ${r.status}`);
      if (r.assignee && r.assignee !== op.id) return fail("ALREADY_ASSIGNED", `Déjà pris par ${r.assignee}`);
      const at = this.now();
      await tx.query(`UPDATE ops_cases SET assignee = $2, status = 'IN_PROGRESS' WHERE id = $1`, [id, op.id]);
      await this.audit.appendIn(tx, at, op.id, "CASE_CLAIMED", id);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  reassign(id: string, admin: Operator, to: Operator): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (admin.role !== "ADMIN") return fail("NOT_ALLOWED", "Réaffectation réservée aux ADMIN");
      if (!this.canHandle(to, r)) return fail("NOT_ALLOWED", `${to.id} n'est pas habilité pour ${r.source}`);
      if (r.status === "RESOLVED") return fail("INVALID_STATE", "Cas résolu");
      const at = this.now();
      await tx.query(`UPDATE ops_cases SET assignee = $2, status = CASE WHEN status = 'OPEN' THEN 'IN_PROGRESS' ELSE status END WHERE id = $1`, [id, to.id]);
      await this.audit.appendIn(tx, at, admin.id, "CASE_REASSIGNED", id, `→ ${to.id}`);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  release(id: string, op: Operator): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.assignee !== op.id && op.role !== "ADMIN") return fail("NOT_ASSIGNEE", "Vous n'êtes pas l'assigné");
      if (r.status === "RESOLVED" || r.status === "PENDING_APPROVAL") return fail("INVALID_STATE", `État ${r.status}`);
      await tx.query(`UPDATE ops_cases SET assignee = NULL, status = 'OPEN' WHERE id = $1`, [id]);
      await this.audit.appendIn(tx, this.now(), op.id, "CASE_RELEASED", id);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  wait(id: string, op: Operator, note: string): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.assignee !== op.id) return fail("NOT_ASSIGNEE", "Vous n'êtes pas l'assigné");
      if (r.status !== "IN_PROGRESS") return fail("INVALID_STATE", `État ${r.status}`);
      if (!note.trim()) return fail("INVALID_INPUT", "Précisez ce qui est attendu");
      await tx.query(`UPDATE ops_cases SET status = 'WAITING' WHERE id = $1`, [id]);
      await this.audit.appendIn(tx, this.now(), op.id, "CASE_WAITING", id, note);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  resolve(id: string, op: Operator, code: string, note: string): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.assignee !== op.id) return fail("NOT_ASSIGNEE", "Prenez le cas avant de le résoudre");
      if (r.status !== "IN_PROGRESS" && r.status !== "WAITING") return fail("INVALID_STATE", `État ${r.status}`);
      if (!code.trim() || !note.trim()) return fail("INVALID_INPUT", "Code et note de résolution obligatoires");
      const at = this.now();
      const needsSecond = r.amountAtStakeMinor > this.cfg.fourEyesMinor;
      await tx.query(
        `UPDATE ops_cases SET resolution_code = $2, resolution_note = $3, resolved_by = $4,
           resolved_at = to_timestamp($5::double precision / 1000), status = $6 WHERE id = $1`,
        [id, code, note, op.id, at, needsSecond ? "PENDING_APPROVAL" : "RESOLVED"]);
      await this.audit.appendIn(tx, at, op.id, needsSecond ? "CASE_RESOLUTION_PROPOSED" : "CASE_RESOLVED", id, `${code}: ${note}`);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  approve(id: string, approver: Operator): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.status !== "PENDING_APPROVAL" || !r.resolution) return fail("INVALID_STATE", "Aucune résolution à approuver");
      if (approver.role === "SUPPORT") return fail("NOT_ALLOWED", "Approbation réservée FINANCE/ADMIN");
      if (approver.id === r.resolution.by) return fail("SAME_PERSON", "L'approbateur doit être différent");
      await tx.query(`UPDATE ops_cases SET approved_by = $2, status = 'RESOLVED' WHERE id = $1`, [id, approver.id]);
      await this.audit.appendIn(tx, this.now(), approver.id, "CASE_RESOLUTION_APPROVED", id);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  rejectResolution(id: string, approver: Operator, reason: string): Promise<CaseResult> {
    return this.mutate(id, async (tx, r) => {
      if (r.status !== "PENDING_APPROVAL" || !r.resolution) return fail("INVALID_STATE", "Aucune résolution à refuser");
      if (approver.role === "SUPPORT") return fail("NOT_ALLOWED", "Réservé FINANCE/ADMIN");
      if (approver.id === r.resolution.by) return fail("SAME_PERSON", "L'approbateur doit être différent");
      if (!reason.trim()) return fail("INVALID_INPUT", "Motif obligatoire");
      await tx.query(
        `UPDATE ops_cases SET resolution_code = NULL, resolution_note = NULL, resolved_by = NULL, resolved_at = NULL, status = 'IN_PROGRESS' WHERE id = $1`, [id]);
      await this.audit.appendIn(tx, this.now(), approver.id, "CASE_RESOLUTION_REJECTED", id, reason);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  async escalateOverdue(): Promise<CaseRecord[]> {
    return withTransaction(this.db, async (tx) => {
      const at = this.now();
      const rows = await tx.query<CaseRow>(`SELECT ${CASE_COLS} FROM ops_cases WHERE status NOT IN ('RESOLVED','WAITING')`);
      const out: CaseRecord[] = [];
      for (const row of rows.rows) {
        const r = toRecord(row);
        const target = Math.min(Math.floor((at - r.createdAt) / r.slaMs), 3);
        if (target > r.escalationLevel) {
          const severity = target === 1 ? bump(r.severity) : r.severity;
          await tx.query(`UPDATE ops_cases SET escalation_level = $2, severity = $3 WHERE id = $1`, [r.id, target, severity]);
          await this.audit.appendIn(tx, at, "system", "CASE_ESCALATED", r.id, `niveau ${target}`);
          out.push((await this.loadIn(tx, r.id))!);
        }
      }
      return out;
    });
  }

  async queue(op: Operator): Promise<CaseRecord[]> {
    const rows = await this.db.query<CaseRow>(`SELECT ${CASE_COLS} FROM ops_cases WHERE status <> 'RESOLVED'`);
    return rows.rows
      .map(toRecord)
      .filter((r) => this.canHandle(op, r))
      .sort((a, b) => rankSev[a.severity] - rankSev[b.severity] || a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  }

  async dashboard(): Promise<{
    open: number;
    byStatus: Record<CaseStatus, number>;
    bySeverity: Record<Severity, number>;
    overdue: number;
    oldestOpenAgeMs: number;
    amountAtStakeMinor: number;
  }> {
    const at = this.now();
    const rows = await this.db.query<CaseRow>(`SELECT ${CASE_COLS} FROM ops_cases`);
    const byStatus: Record<CaseStatus, number> = { OPEN: 0, IN_PROGRESS: 0, WAITING: 0, PENDING_APPROVAL: 0, RESOLVED: 0 };
    const bySeverity: Record<Severity, number> = { P1: 0, P2: 0, P3: 0 };
    let overdue = 0;
    let oldest = 0;
    let amount = 0;
    let open = 0;
    for (const row of rows.rows) {
      const r = toRecord(row);
      byStatus[r.status]++;
      if (r.status === "RESOLVED") continue;
      open++;
      bySeverity[r.severity]++;
      amount += r.amountAtStakeMinor;
      if (at > r.dueAt) overdue++;
      oldest = Math.max(oldest, at - r.createdAt);
    }
    return { open, byStatus, bySeverity, overdue, oldestOpenAgeMs: oldest, amountAtStakeMinor: amount };
  }
}
