import {
  fail,
  holdKeyForDispute,
  type Decision,
  type DisputeConfig,
  type DisputeRecord,
  type DisputeResult,
  type DisputeState,
  type Evidence,
  type Failure,
  type Outcome,
  type Party,
  type Reviewer,
  type ReviewerRole,
  type SettlementInfo,
} from "@nakul/aftersales";
import type { PgLedger } from "./pg-ledger.js";
import type { PgPayoutGate, PgRefundRegistry } from "./pg-aftersales.js";
import { reserveRefundIn } from "./pg-refund-reserve.js";
import { settlementFromTable, type SettlementsLookup } from "./pg-returns.js";
import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

const rank: Record<ReviewerRole, number> = { AI: 0, AGENT: 1, SENIOR: 2, ADMIN: 3 };

interface DisputeRow {
  id: string;
  order_id: string;
  opened_by: "CUSTOMER" | "SELLER";
  claimed: string;
  state: DisputeState;
  outcome: Outcome | null;
  refund: string | null;
  decided_by: string | null;
  decider_role: ReviewerRole | null;
  approved_by: string | null;
  approver_role: ReviewerRole | null;
  appeal_outcome: Outcome | null;
  appeal_refund: string | null;
  appeal_by: string | null;
  appeal_reviewer_role: ReviewerRole | null;
  appeal_approved_by: string | null;
  appeal_approver_role: ReviewerRole | null;
  decided_at_ms: string | null;
  appeal_decided_at_ms: string | null;
  opened_at_ms: string;
  linked_return_id: string | null;
}

function decisionOf(
  outcome: Outcome | null,
  refund: string | null,
  by: string | null,
  role: ReviewerRole | null,
  approvedBy: string | null,
  approvedRole: ReviewerRole | null,
  atMs: string | null,
): Decision | null {
  if (outcome === null || by === null) return null;
  return {
    outcome,
    refundMinor: Number(refund ?? 0),
    by: { id: by, role: role ?? "AGENT" },
    approvedBy: approvedBy === null ? null : { id: approvedBy, role: approvedRole ?? "SENIOR" },
    at: atMs === null ? null : Number(atMs),
  };
}

/** Service de litiges PostgreSQL : quatre yeux, appel et clôture appliqués dans les transactions. */
export class PgDisputeService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly ledger: PgLedger,
    private readonly gate: PgPayoutGate,
    private readonly registry: PgRefundRegistry,
    private readonly cfg: DisputeConfig,
    private readonly now: () => number,
    private readonly settlements: SettlementsLookup = settlementFromTable,
  ) {}

  private async loadIn(tx: Db, id: string): Promise<DisputeRecord | undefined> {
    const r = await tx.query<DisputeRow>(
      `SELECT id, order_id, opened_by, claimed::text, state, outcome, refund::text, decided_by, decider_role, approved_by,
              approver_role, appeal_outcome, appeal_refund::text, appeal_by, appeal_reviewer_role, appeal_approved_by,
              appeal_approver_role, linked_return_id,
              round(extract(epoch from decided_at) * 1000)::bigint::text AS decided_at_ms,
              round(extract(epoch from appeal_decided_at) * 1000)::bigint::text AS appeal_decided_at_ms,
              round(extract(epoch from opened_at) * 1000)::bigint::text AS opened_at_ms
       FROM disputes WHERE id = $1`, [id]);
    const row = r.rows[0];
    if (!row) return undefined;

    const ev = await tx.query<{ by_party: Party; kind: Evidence["kind"]; ref: string; at_ms: string }>(
      `SELECT by_party, kind, ref, round(extract(epoch from at) * 1000)::bigint::text AS at_ms FROM dispute_evidence WHERE dispute_id = $1 ORDER BY id`, [id]);
    const props = await tx.query<{ outcome: Outcome; refund: string; rationale: string; at_ms: string }>(
      `SELECT outcome, refund::text, rationale, round(extract(epoch from at) * 1000)::bigint::text AS at_ms FROM dispute_ai_proposals WHERE dispute_id = $1 ORDER BY id`, [id]);

    const decision = decisionOf(row.outcome, row.refund, row.decided_by, row.decider_role, row.approved_by, row.approver_role, row.decided_at_ms);
    const appealDecision = decisionOf(row.appeal_outcome, row.appeal_refund, row.appeal_by, row.appeal_reviewer_role, row.appeal_approved_by, row.appeal_approver_role, row.appeal_decided_at_ms);
    return {
      id: row.id,
      orderId: row.order_id,
      openedBy: row.opened_by,
      claimedMinor: Number(row.claimed),
      linkedReturnId: row.linked_return_id,
      state: row.state,
      evidence: ev.rows.map((x) => ({ by: x.by_party, kind: x.kind, ref: x.ref, at: Number(x.at_ms) })),
      aiProposals: props.rows.map((x) => ({ outcome: x.outcome, refundMinor: Number(x.refund), rationale: x.rationale, at: Number(x.at_ms) })),
      decision,
      appealed: row.state === "APPEALED" || row.appeal_by !== null,
      appealDecision,
      closedRefundMinor: row.state === "CLOSED" ? Number(row.appeal_refund ?? row.refund ?? 0) : null,
      openedAt: Number(row.opened_at_ms),
    };
  }

  private async requireIn(tx: Db, id: string): Promise<DisputeRecord | Failure> {
    const d = await this.loadIn(tx, id);
    return d ?? fail("UNKNOWN", "Litige inconnu");
  }

  async get(id: string): Promise<DisputeRecord | undefined> {
    return this.loadIn(this.db, id);
  }

  open(input: { disputeId: string; orderId: string; openedBy: "CUSTOMER" | "SELLER"; claimedMinor: number; linkedReturnId?: string }): Promise<DisputeResult> {
    return withTransaction(this.db, async (tx) => {
      const existing = await this.loadIn(tx, input.disputeId);
      if (existing) return { ok: true, record: existing };
      const s = await this.settlements(tx, input.orderId);
      if (!s) return fail("UNKNOWN", "Commande inconnue");
      if (!Number.isSafeInteger(input.claimedMinor) || input.claimedMinor <= 0) return fail("INVALID_INPUT", "Montant invalide");
      if (input.claimedMinor > s.grossMinor) return fail("REFUND_EXCEEDS_ORDER", "Montant supérieur à la commande");
      const now = this.now();
      await tx.query(
        `INSERT INTO disputes (id, order_id, opened_by, claimed, state, linked_return_id, opened_at)
         VALUES ($1,$2,$3,$4,'EVIDENCE_COLLECTION',$5, to_timestamp($6::double precision / 1000))`,
        [input.disputeId, input.orderId, input.openedBy, input.claimedMinor, input.linkedReturnId ?? null, now]);
      await this.gate.addHoldIn(tx, input.orderId, holdKeyForDispute(input.disputeId));
      return { ok: true, record: (await this.loadIn(tx, input.disputeId))! };
    });
  }

  addEvidence(id: string, e: Omit<Evidence, "at">): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (d.state !== "EVIDENCE_COLLECTION") return fail("INVALID_STATE", `État ${d.state}`);
      if (!e.ref.trim()) return fail("INVALID_INPUT", "Référence de preuve vide");
      await tx.query(`INSERT INTO dispute_evidence (dispute_id, by_party, kind, ref, at) VALUES ($1,$2,$3,$4, to_timestamp($5::double precision / 1000))`,
        [id, e.by, e.kind, e.ref, this.now()]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  closeEvidence(id: string): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (d.state !== "EVIDENCE_COLLECTION") return fail("INVALID_STATE", `État ${d.state}`);
      if (d.evidence.length === 0) return fail("NO_EVIDENCE", "Aucune preuve versée au dossier");
      await tx.query(`UPDATE disputes SET state = 'UNDER_REVIEW' WHERE id = $1`, [id]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  propose(id: string, p: { outcome: Outcome; refundMinor: number; rationale: string }): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (d.state !== "UNDER_REVIEW") return fail("INVALID_STATE", `État ${d.state}`);
      await tx.query(`INSERT INTO dispute_ai_proposals (dispute_id, outcome, refund, rationale, at) VALUES ($1,$2,$3,$4, to_timestamp($5::double precision / 1000))`,
        [id, p.outcome, p.refundMinor, p.rationale, this.now()]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  private checkDecision(d: DisputeRecord, reviewer: Reviewer, outcome: Outcome, refundMinor: number) {
    if (reviewer.role === "AI") return fail("AI_CANNOT_DECIDE", "L'IA ne décide jamais d'un litige");
    if (!Number.isSafeInteger(refundMinor) || refundMinor < 0) return fail("INVALID_INPUT", "Montant invalide");
    if (outcome === "SELLER_FAVOR" && refundMinor !== 0) return fail("INVALID_INPUT", "Décision vendeur : remboursement nul");
    if (outcome !== "SELLER_FAVOR" && refundMinor === 0) return fail("INVALID_INPUT", "Remboursement nul incohérent");
    if (refundMinor > d.claimedMinor) return fail("REFUND_EXCEEDS_ORDER", "Supérieur au montant réclamé");
    const ceiling = reviewer.role === "ADMIN" ? Infinity : reviewer.role === "SENIOR" ? this.cfg.ceilingMinor.SENIOR : this.cfg.ceilingMinor.AGENT;
    if (refundMinor > ceiling) return fail("ABOVE_AUTHORITY", "Montant au-dessus de votre plafond");
    return null;
  }

  private needsSecond(refundMinor: number): boolean {
    return refundMinor > this.cfg.fourEyesMinor;
  }

  decide(id: string, reviewer: Reviewer, outcome: Outcome, refundMinor: number): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (d.state !== "UNDER_REVIEW") return fail("INVALID_STATE", `État ${d.state}`);
      const err = this.checkDecision(d, reviewer, outcome, refundMinor);
      if (err) return err;
      const pending = this.needsSecond(refundMinor);
      const now = this.now();
      await tx.query(
        `UPDATE disputes SET outcome = $2, refund = $3, decided_by = $4, decider_role = $5,
           decided_at = $6, state = $7 WHERE id = $1`,
        [id, outcome, refundMinor, reviewer.id, reviewer.role, pending ? null : new Date(now).toISOString(), pending ? d.state : "DECIDED"]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  approve(id: string, approver: Reviewer): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      const target = d.state === "APPEALED" ? d.appealDecision : d.decision;
      if (!target || target.at !== null) return fail("INVALID_STATE", "Aucune décision en attente d'approbation");
      if (approver.role === "AI") return fail("AI_CANNOT_DECIDE", "L'IA n'approuve pas");
      if (rank[approver.role] < rank.SENIOR) return fail("ABOVE_AUTHORITY", "Approbation réservée SENIOR/ADMIN");
      if (approver.id === target.by.id) return fail("SAME_PERSON", "L'approbateur doit être différent du décideur");
      const nowIso = new Date(this.now()).toISOString();
      if (d.state === "APPEALED") {
        await tx.query(`UPDATE disputes SET appeal_approved_by = $2, appeal_approver_role = $3, appeal_decided_at = $4 WHERE id = $1`,
          [id, approver.id, approver.role, nowIso]);
      } else {
        await tx.query(`UPDATE disputes SET approved_by = $2, approver_role = $3, decided_at = $4, state = 'DECIDED' WHERE id = $1`,
          [id, approver.id, approver.role, nowIso]);
      }
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  appeal(id: string, party: Party): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (party === "OPERATOR") return fail("NOT_ALLOWED", "Seules les parties font appel");
      if (d.state !== "DECIDED" || !d.decision || d.decision.at === null) return fail("INVALID_STATE", `État ${d.state}`);
      if (d.appealed) return fail("APPEAL_NOT_ALLOWED", "Un seul appel est possible");
      if (this.now() > d.decision.at + this.cfg.appealWindowMs) return fail("APPEAL_WINDOW_CLOSED", "Délai d'appel dépassé");
      await tx.query(`UPDATE disputes SET state = 'APPEALED' WHERE id = $1`, [id]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  decideAppeal(id: string, reviewer: Reviewer, outcome: Outcome, refundMinor: number): Promise<DisputeResult> {
    return this.mutate(id, async (tx, d) => {
      if (d.state !== "APPEALED" || !d.decision) return fail("INVALID_STATE", `État ${d.state}`);
      if (reviewer.role !== "AI" && rank[reviewer.role] < rank.SENIOR) return fail("ABOVE_AUTHORITY", "Appel : SENIOR ou ADMIN");
      if (reviewer.id === d.decision.by.id || reviewer.id === d.decision.approvedBy?.id) return fail("SAME_PERSON", "Le réviseur d'appel doit être différent");
      const err = this.checkDecision(d, reviewer, outcome, refundMinor);
      if (err) return err;
      const pending = this.needsSecond(refundMinor);
      await tx.query(
        `UPDATE disputes SET appeal_outcome = $2, appeal_refund = $3, appeal_by = $4, appeal_reviewer_role = $5,
           appeal_decided_at = $6, appeal_approved_by = NULL, appeal_approver_role = NULL WHERE id = $1`,
        [id, outcome, refundMinor, reviewer.id, reviewer.role, pending ? null : new Date(this.now()).toISOString()]);
      return { ok: true, record: (await this.loadIn(tx, id))! };
    });
  }

  close(id: string): Promise<DisputeResult<{ record: DisputeRecord; refundMinor: number; reserve: Awaited<ReturnType<typeof reserveRefundIn>> | null }>> {
    return withTransaction(this.db, async (tx) => {
      const loaded = await this.loadIn(tx, id);
      if (!loaded) return fail("UNKNOWN", "Litige inconnu");
      const d = loaded;
      if (d.state === "CLOSED") return { ok: true, record: d, refundMinor: d.closedRefundMinor ?? 0, reserve: null };

      let final: Decision | null = null;
      if (d.state === "DECIDED" && d.decision && d.decision.at !== null) {
        if (this.now() < d.decision.at + this.cfg.appealWindowMs) return fail("NOT_FINAL", "Délai d'appel en cours");
        final = d.decision;
      } else if (d.state === "APPEALED") {
        if (!d.appealDecision || d.appealDecision.at === null) return fail("NOT_FINAL", "Appel non tranché");
        final = d.appealDecision;
      }
      if (!final) return fail("NOT_FINAL", "Décision non définitive");

      let reserve: Awaited<ReturnType<typeof reserveRefundIn>> | null = null;
      if (final.refundMinor > 0) {
        const s = await this.settlements(tx, d.orderId);
        if (!s) return fail("UNKNOWN", "Commande inconnue");
        if (!(await this.registry.allocateIn(tx, `dispute:${d.id}`, d.orderId, final.refundMinor)))
          return fail("REFUND_EXCEEDS_ORDER", "Remboursements cumulés supérieurs au montant payé");
        reserve = await reserveRefundIn(this.ledger, tx, `dispute:${d.id}`, s, final.refundMinor);
        if (reserve.kind === "SELLER_BALANCE_INSUFFICIENT")
          return fail("SELLER_RECOVERY_REQUIRED", `Solde vendeur insuffisant (manque ${reserve.shortfallMinor}) : recouvrement humain`);
      }
      await tx.query(`UPDATE disputes SET state = 'CLOSED', closed_at = to_timestamp($2::double precision / 1000) WHERE id = $1`, [id, this.now()]);
      await this.gate.removeHoldIn(tx, d.orderId, holdKeyForDispute(d.id));
      if (d.linkedReturnId) await this.gate.removeHoldIn(tx, d.orderId, `return:${d.linkedReturnId}`);
      return { ok: true, record: (await this.loadIn(tx, id))!, refundMinor: final.refundMinor, reserve };
    });
  }

  private mutate(id: string, fn: (tx: Db, d: DisputeRecord) => Promise<DisputeResult>): Promise<DisputeResult> {
    return withTransaction(this.db, async (tx) => {
      const loaded = await this.requireIn(tx, id);
      if ("ok" in loaded) return loaded;
      return fn(tx, loaded);
    });
  }
}
