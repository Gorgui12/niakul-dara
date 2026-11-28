import { AuditLog } from "./audit.js";

export type CaseSource = "PAYMENT" | "SHIPMENT" | "RETURN" | "DISPUTE" | "RECONCILIATION" | "RECOVERY" | "MANUAL";
export type Severity = "P1" | "P2" | "P3";
export type CaseStatus = "OPEN" | "IN_PROGRESS" | "WAITING" | "PENDING_APPROVAL" | "RESOLVED";
export type Role = "SUPPORT" | "FINANCE" | "ADMIN";
export interface Operator {
  id: string;
  role: Role;
}

export interface CaseRecord {
  id: string;
  source: CaseSource;
  kind: string;
  detail: string;
  orderId: string | null;
  amountAtStakeMinor: number;
  severity: Severity;
  status: CaseStatus;
  assignee: string | null;
  createdAt: number;
  dueAt: number;
  /** Intervalle SLA fixé à la création : l'escalade ne le raccourcit pas. */
  slaMs: number;
  escalationLevel: number;
  resolution: { code: string; note: string; by: string; at: number; approvedBy: string | null } | null;
}

export type CaseErrorCode =
  | "UNKNOWN"
  | "NOT_ALLOWED"
  | "ALREADY_ASSIGNED"
  | "INVALID_STATE"
  | "INVALID_INPUT"
  | "SAME_PERSON"
  | "NOT_ASSIGNEE";
export type CaseResult = { ok: true; record: CaseRecord } | { ok: false; code: CaseErrorCode; message: string };
const fail = (code: CaseErrorCode, message: string): CaseResult => ({ ok: false, code, message });

export interface OpsConfig {
  slaMs: Record<Severity, number>;
  /** Un cas dont l'enjeu dépasse ce montant passe en P1 (argent en jeu). */
  p1AmountMinor: number;
  /** Résolution d'un cas dont l'enjeu dépasse ce montant : seconde approbation obligatoire. */
  fourEyesMinor: number;
}

export const DEFAULT_OPS_CONFIG: OpsConfig = {
  slaMs: { P1: 4 * 3_600_000, P2: 24 * 3_600_000, P3: 72 * 3_600_000 },
  p1AmountMinor: 100_000,
  fourEyesMinor: 100_000,
};

/** Gravité de base par type d'anomalie ; les types inconnus tombent en P2 (jamais ignorés). */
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
  // Dossiers sensibles remontés par le centre de support (fraude, sécurité du compte) : traités en priorité.
  SECURITY_REPORT: "P1",
  MANUAL_ESCALATION: "P2",
};

/** Qui peut traiter quoi. ADMIN peut tout. */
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

export interface IngestInput {
  source: CaseSource;
  /** Identifiant stable dans le module d'origine : garantit l'idempotence de l'ingestion. */
  sourceId: string;
  kind: string;
  detail: string;
  orderId?: string;
  amountAtStakeMinor?: number;
}

export class OperationsCenter {
  readonly audit = new AuditLog();
  private readonly cases = new Map<string, CaseRecord>();

  constructor(
    private readonly now: () => number,
    private readonly cfg: OpsConfig = DEFAULT_OPS_CONFIG,
  ) {}

  get(id: string): CaseRecord | undefined {
    return this.cases.get(id);
  }

  /** Crée le cas, ou retourne l'existant si la même anomalie est signalée à nouveau. */
  ingest(input: IngestInput): CaseRecord {
    const id = `${input.source}:${input.sourceId}`;
    const existing = this.cases.get(id);
    if (existing) return existing;
    const amount = input.amountAtStakeMinor ?? 0;
    let severity: Severity = BASE_SEVERITY[input.kind] ?? "P2";
    if (amount >= this.cfg.p1AmountMinor) severity = "P1";
    const at = this.now();
    const record: CaseRecord = {
      id,
      source: input.source,
      kind: input.kind,
      detail: input.detail,
      orderId: input.orderId ?? null,
      amountAtStakeMinor: amount,
      severity,
      status: "OPEN",
      assignee: null,
      createdAt: at,
      dueAt: at + this.cfg.slaMs[severity],
      slaMs: this.cfg.slaMs[severity],
      escalationLevel: 0,
      resolution: null,
    };
    this.cases.set(id, record);
    this.audit.append(at, "system", "CASE_OPENED", id, `${input.kind} ${severity}`);
    return record;
  }

  /** Ouvre un cas de recouvrement quand le solde vendeur ne couvre pas un remboursement dû. */
  openRecovery(input: { orderId: string; sellerId: string; shortfallMinor: number; reference: string }): CaseRecord {
    return this.ingest({
      source: "RECOVERY",
      sourceId: input.reference,
      kind: "SELLER_RECOVERY_REQUIRED",
      detail: `Vendeur ${input.sellerId} : ${input.shortfallMinor} à recouvrer pour la commande ${input.orderId}`,
      orderId: input.orderId,
      amountAtStakeMinor: input.shortfallMinor,
    });
  }

  private canHandle(op: Operator, rec: CaseRecord): boolean {
    return HANDLERS[rec.source].includes(op.role);
  }

  private load(id: string): CaseRecord | CaseResult {
    return this.cases.get(id) ?? fail("UNKNOWN", "Cas inconnu");
  }

  claim(id: string, op: Operator): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (!this.canHandle(op, r)) return fail("NOT_ALLOWED", `Le rôle ${op.role} ne traite pas les cas ${r.source}`);
    if (r.status === "RESOLVED" || r.status === "PENDING_APPROVAL") return fail("INVALID_STATE", `État ${r.status}`);
    if (r.assignee && r.assignee !== op.id) return fail("ALREADY_ASSIGNED", `Déjà pris par ${r.assignee}`);
    r.assignee = op.id;
    r.status = "IN_PROGRESS";
    this.audit.append(this.now(), op.id, "CASE_CLAIMED", id);
    return { ok: true, record: r };
  }

  /** Réaffectation : ADMIN uniquement, vers un opérateur habilité. */
  reassign(id: string, admin: Operator, to: Operator): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (admin.role !== "ADMIN") return fail("NOT_ALLOWED", "Réaffectation réservée aux ADMIN");
    if (!this.canHandle(to, r)) return fail("NOT_ALLOWED", `${to.id} n'est pas habilité pour ${r.source}`);
    if (r.status === "RESOLVED") return fail("INVALID_STATE", "Cas résolu");
    r.assignee = to.id;
    if (r.status === "OPEN") r.status = "IN_PROGRESS";
    this.audit.append(this.now(), admin.id, "CASE_REASSIGNED", id, `→ ${to.id}`);
    return { ok: true, record: r };
  }

  release(id: string, op: Operator): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.assignee !== op.id && op.role !== "ADMIN") return fail("NOT_ASSIGNEE", "Vous n'êtes pas l'assigné");
    if (r.status === "RESOLVED" || r.status === "PENDING_APPROVAL") return fail("INVALID_STATE", `État ${r.status}`);
    r.assignee = null;
    r.status = "OPEN";
    this.audit.append(this.now(), op.id, "CASE_RELEASED", id);
    return { ok: true, record: r };
  }

  wait(id: string, op: Operator, note: string): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.assignee !== op.id) return fail("NOT_ASSIGNEE", "Vous n'êtes pas l'assigné");
    if (r.status !== "IN_PROGRESS") return fail("INVALID_STATE", `État ${r.status}`);
    if (!note.trim()) return fail("INVALID_INPUT", "Précisez ce qui est attendu");
    r.status = "WAITING";
    this.audit.append(this.now(), op.id, "CASE_WAITING", id, note);
    return { ok: true, record: r };
  }

  /**
   * Résolution motivée, par l'assigné. Si l'enjeu dépasse le seuil, le cas passe en attente d'approbation
   * d'une seconde personne (quatre yeux) avant d'être résolu.
   */
  resolve(id: string, op: Operator, code: string, note: string): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.assignee !== op.id) return fail("NOT_ASSIGNEE", "Prenez le cas avant de le résoudre");
    if (r.status !== "IN_PROGRESS" && r.status !== "WAITING") return fail("INVALID_STATE", `État ${r.status}`);
    if (!code.trim() || !note.trim()) return fail("INVALID_INPUT", "Code et note de résolution obligatoires");
    const at = this.now();
    const needsSecond = r.amountAtStakeMinor > this.cfg.fourEyesMinor;
    r.resolution = { code, note, by: op.id, at, approvedBy: null };
    r.status = needsSecond ? "PENDING_APPROVAL" : "RESOLVED";
    this.audit.append(at, op.id, needsSecond ? "CASE_RESOLUTION_PROPOSED" : "CASE_RESOLVED", id, `${code}: ${note}`);
    return { ok: true, record: r };
  }

  approve(id: string, approver: Operator): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.status !== "PENDING_APPROVAL" || !r.resolution) return fail("INVALID_STATE", "Aucune résolution à approuver");
    if (approver.role === "SUPPORT") return fail("NOT_ALLOWED", "Approbation réservée FINANCE/ADMIN");
    if (approver.id === r.resolution.by) return fail("SAME_PERSON", "L'approbateur doit être différent");
    r.resolution.approvedBy = approver.id;
    r.status = "RESOLVED";
    this.audit.append(this.now(), approver.id, "CASE_RESOLUTION_APPROVED", id);
    return { ok: true, record: r };
  }

  /** Refuse la proposition : le cas retourne à l'assigné avec la raison au journal. */
  rejectResolution(id: string, approver: Operator, reason: string): CaseResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.status !== "PENDING_APPROVAL" || !r.resolution) return fail("INVALID_STATE", "Aucune résolution à refuser");
    if (approver.role === "SUPPORT") return fail("NOT_ALLOWED", "Réservé FINANCE/ADMIN");
    if (approver.id === r.resolution.by) return fail("SAME_PERSON", "L'approbateur doit être différent");
    if (!reason.trim()) return fail("INVALID_INPUT", "Motif obligatoire");
    r.resolution = null;
    r.status = "IN_PROGRESS";
    this.audit.append(this.now(), approver.id, "CASE_RESOLUTION_REJECTED", id, reason);
    return { ok: true, record: r };
  }

  /** Monte d'un niveau chaque cas dont l'échéance SLA est dépassée (une fois par échéance). */
  escalateOverdue(): CaseRecord[] {
    const at = this.now();
    const out: CaseRecord[] = [];
    for (const r of this.cases.values()) {
      if (r.status === "RESOLVED") continue;
      // Un cas en attente d'un tiers (WAITING) garde son échéance mais n'escalade pas.
      if (r.status === "WAITING") continue;
      const levelsDue = Math.floor((at - r.createdAt) / r.slaMs);
      const target = Math.min(levelsDue, 3);
      if (target > r.escalationLevel) {
        r.escalationLevel = target;
        if (target === 1) r.severity = bump(r.severity);
        this.audit.append(at, "system", "CASE_ESCALATED", r.id, `niveau ${target}`);
        out.push(r);
      }
    }
    return out;
  }

  /** File de travail : gravité, puis échéance la plus proche. Filtrée par habilitation de l'opérateur. */
  queue(op: Operator): CaseRecord[] {
    return [...this.cases.values()]
      .filter((r) => r.status !== "RESOLVED" && this.canHandle(op, r))
      .sort((a, b) => rankSev[a.severity] - rankSev[b.severity] || a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  }

  dashboard(): {
    open: number;
    byStatus: Record<CaseStatus, number>;
    bySeverity: Record<Severity, number>;
    overdue: number;
    oldestOpenAgeMs: number;
    amountAtStakeMinor: number;
  } {
    const at = this.now();
    const byStatus: Record<CaseStatus, number> = { OPEN: 0, IN_PROGRESS: 0, WAITING: 0, PENDING_APPROVAL: 0, RESOLVED: 0 };
    const bySeverity: Record<Severity, number> = { P1: 0, P2: 0, P3: 0 };
    let overdue = 0;
    let oldest = 0;
    let amount = 0;
    let open = 0;
    for (const r of this.cases.values()) {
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
