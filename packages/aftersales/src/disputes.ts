import type { Ledger } from "@nakul/ledger";
import { PayoutGate } from "./payout-gate.js";
import { RefundRegistry } from "./refund-registry.js";
import { reserveRefund, type ReserveResult, type SettlementInfo } from "./refund-reserve.js";
import { fail, type Failure } from "./result.js";

export type DisputeState = "EVIDENCE_COLLECTION" | "UNDER_REVIEW" | "DECIDED" | "APPEALED" | "CLOSED";
export type Party = "CUSTOMER" | "SELLER" | "OPERATOR";
export type ReviewerRole = "AI" | "AGENT" | "SENIOR" | "ADMIN";
export type Outcome = "CUSTOMER_FAVOR" | "SELLER_FAVOR" | "SPLIT";

export interface Reviewer {
  id: string;
  role: ReviewerRole;
}

export interface Evidence {
  by: Party;
  kind: "PHOTO" | "MESSAGE" | "TRACKING" | "DOCUMENT";
  ref: string;
  at: number;
}

export interface Decision {
  outcome: Outcome;
  refundMinor: number;
  by: Reviewer;
  approvedBy: Reviewer | null;
  at: number | null;
}

export interface DisputeRecord {
  id: string;
  orderId: string;
  openedBy: "CUSTOMER" | "SELLER";
  claimedMinor: number;
  linkedReturnId: string | null;
  state: DisputeState;
  evidence: Evidence[];
  aiProposals: Array<{ outcome: Outcome; refundMinor: number; rationale: string; at: number }>;
  decision: Decision | null;
  appealed: boolean;
  appealDecision: Decision | null;
  closedRefundMinor: number | null;
  openedAt: number;
}

export interface DisputeConfig {
  appealWindowMs: number;
  /** Plafond de remboursement décidable seul, par rôle. */
  ceilingMinor: { AGENT: number; SENIOR: number };
  /** Au-delà : une seconde personne (SENIOR ou ADMIN, différente) doit approuver. */
  fourEyesMinor: number;
}

export type DisputeResult<T = { record: DisputeRecord }> = ({ ok: true } & T) | Failure;

const rank: Record<ReviewerRole, number> = { AI: 0, AGENT: 1, SENIOR: 2, ADMIN: 3 };
export const holdKeyForDispute = (id: string) => `dispute:${id}`;

export class DisputeService {
  private readonly disputes = new Map<string, DisputeRecord>();

  constructor(
    private readonly ledger: Ledger,
    private readonly gate: PayoutGate,
    private readonly registry: RefundRegistry,
    private readonly settlements: (orderId: string) => SettlementInfo | undefined,
    private readonly cfg: DisputeConfig,
    private readonly now: () => number,
  ) {}

  get(id: string): DisputeRecord | undefined {
    return this.disputes.get(id);
  }

  open(input: {
    disputeId: string;
    orderId: string;
    openedBy: "CUSTOMER" | "SELLER";
    claimedMinor: number;
    linkedReturnId?: string;
  }): DisputeResult {
    const existing = this.disputes.get(input.disputeId);
    if (existing) return { ok: true, record: existing };
    const s = this.settlements(input.orderId);
    if (!s) return fail("UNKNOWN", "Commande inconnue");
    if (!Number.isSafeInteger(input.claimedMinor) || input.claimedMinor <= 0) return fail("INVALID_INPUT", "Montant invalide");
    if (input.claimedMinor > s.grossMinor) return fail("REFUND_EXCEEDS_ORDER", "Montant supérieur à la commande");
    const record: DisputeRecord = {
      id: input.disputeId,
      orderId: input.orderId,
      openedBy: input.openedBy,
      claimedMinor: input.claimedMinor,
      linkedReturnId: input.linkedReturnId ?? null,
      state: "EVIDENCE_COLLECTION",
      evidence: [],
      aiProposals: [],
      decision: null,
      appealed: false,
      appealDecision: null,
      closedRefundMinor: null,
      openedAt: this.now(),
    };
    this.disputes.set(record.id, record);
    this.gate.addHold(input.orderId, holdKeyForDispute(record.id));
    return { ok: true, record };
  }

  private load(id: string): DisputeRecord | Failure {
    return this.disputes.get(id) ?? fail("UNKNOWN", "Litige inconnu");
  }

  addEvidence(id: string, e: Omit<Evidence, "at">): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (d.state !== "EVIDENCE_COLLECTION") return fail("INVALID_STATE", `État ${d.state}`);
    if (!e.ref.trim()) return fail("INVALID_INPUT", "Référence de preuve vide");
    d.evidence.push({ ...e, at: this.now() });
    return { ok: true, record: d };
  }

  closeEvidence(id: string): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (d.state !== "EVIDENCE_COLLECTION") return fail("INVALID_STATE", `État ${d.state}`);
    if (d.evidence.length === 0) return fail("NO_EVIDENCE", "Aucune preuve versée au dossier");
    d.state = "UNDER_REVIEW";
    return { ok: true, record: d };
  }

  /** L'IA peut seulement PROPOSER : une proposition n'a aucun effet sur le dossier décisionnel. */
  propose(id: string, p: { outcome: Outcome; refundMinor: number; rationale: string }): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (d.state !== "UNDER_REVIEW") return fail("INVALID_STATE", `État ${d.state}`);
    d.aiProposals.push({ ...p, at: this.now() });
    return { ok: true, record: d };
  }

  private checkDecision(d: DisputeRecord, reviewer: Reviewer, outcome: Outcome, refundMinor: number): Failure | null {
    if (reviewer.role === "AI") return fail("AI_CANNOT_DECIDE", "L'IA ne décide jamais d'un litige");
    if (!Number.isSafeInteger(refundMinor) || refundMinor < 0) return fail("INVALID_INPUT", "Montant invalide");
    if (outcome === "SELLER_FAVOR" && refundMinor !== 0) return fail("INVALID_INPUT", "Décision vendeur : remboursement nul");
    if (outcome !== "SELLER_FAVOR" && refundMinor === 0) return fail("INVALID_INPUT", "Remboursement nul incohérent");
    if (refundMinor > d.claimedMinor) return fail("REFUND_EXCEEDS_ORDER", "Supérieur au montant réclamé");
    const ceiling =
      reviewer.role === "ADMIN" ? Infinity : reviewer.role === "SENIOR" ? this.cfg.ceilingMinor.SENIOR : this.cfg.ceilingMinor.AGENT;
    if (refundMinor > ceiling) return fail("ABOVE_AUTHORITY", "Montant au-dessus de votre plafond");
    return null;
  }

  private needsSecond(refundMinor: number): boolean {
    return refundMinor > this.cfg.fourEyesMinor;
  }

  decide(id: string, reviewer: Reviewer, outcome: Outcome, refundMinor: number): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (d.state !== "UNDER_REVIEW") return fail("INVALID_STATE", `État ${d.state}`);
    const err = this.checkDecision(d, reviewer, outcome, refundMinor);
    if (err) return err;
    const pending = this.needsSecond(refundMinor);
    d.decision = { outcome, refundMinor, by: reviewer, approvedBy: null, at: pending ? null : this.now() };
    if (!pending) d.state = "DECIDED";
    return { ok: true, record: d };
  }

  /** Seconde approbation (quatre yeux) : approbateur différent, rôle SENIOR ou ADMIN. */
  approve(id: string, approver: Reviewer): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    const target = d.state === "APPEALED" ? d.appealDecision : d.decision;
    if (!target || target.at !== null) return fail("INVALID_STATE", "Aucune décision en attente d'approbation");
    if (approver.role === "AI") return fail("AI_CANNOT_DECIDE", "L'IA n'approuve pas");
    if (rank[approver.role] < rank.SENIOR) return fail("ABOVE_AUTHORITY", "Approbation réservée SENIOR/ADMIN");
    if (approver.id === target.by.id) return fail("SAME_PERSON", "L'approbateur doit être différent du décideur");
    target.approvedBy = approver;
    target.at = this.now();
    if (d.state === "UNDER_REVIEW") d.state = "DECIDED";
    return { ok: true, record: d };
  }

  appeal(id: string, party: Party): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (party === "OPERATOR") return fail("NOT_ALLOWED", "Seules les parties font appel");
    if (d.state !== "DECIDED" || !d.decision || d.decision.at === null) return fail("INVALID_STATE", `État ${d.state}`);
    if (d.appealed) return fail("APPEAL_NOT_ALLOWED", "Un seul appel est possible");
    if (this.now() > d.decision.at + this.cfg.appealWindowMs) return fail("APPEAL_WINDOW_CLOSED", "Délai d'appel dépassé");
    d.appealed = true;
    d.state = "APPEALED";
    return { ok: true, record: d };
  }

  /** L'appel est tranché par une personne différente de celle qui a décidé et de celle qui a approuvé. */
  decideAppeal(id: string, reviewer: Reviewer, outcome: Outcome, refundMinor: number): DisputeResult {
    const d = this.load(id);
    if ("ok" in d) return d;
    if (d.state !== "APPEALED" || !d.decision) return fail("INVALID_STATE", `État ${d.state}`);
    if (reviewer.role !== "AI" && rank[reviewer.role] < rank.SENIOR) return fail("ABOVE_AUTHORITY", "Appel : SENIOR ou ADMIN");
    if (reviewer.id === d.decision.by.id || reviewer.id === d.decision.approvedBy?.id)
      return fail("SAME_PERSON", "Le réviseur d'appel doit être différent");
    const err = this.checkDecision(d, reviewer, outcome, refundMinor);
    if (err) return err;
    const pending = this.needsSecond(refundMinor);
    d.appealDecision = { outcome, refundMinor, by: reviewer, approvedBy: null, at: pending ? null : this.now() };
    return { ok: true, record: d };
  }

  /**
   * Clôture : seul moment où le remboursement est autorisé. Exige que la décision soit définitive
   * (délai d'appel écoulé sans appel, ou appel tranché). Idempotent.
   */
  close(id: string): DisputeResult<{ record: DisputeRecord; refundMinor: number; reserve: ReserveResult | null }> {
    const d = this.load(id);
    if ("ok" in d) return d;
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

    let reserve: ReserveResult | null = null;
    if (final.refundMinor > 0) {
      const s = this.settlements(d.orderId);
      if (!s) return fail("UNKNOWN", "Commande inconnue");
      if (!this.registry.allocate(`dispute:${d.id}`, d.orderId, final.refundMinor, s.grossMinor))
        return fail("REFUND_EXCEEDS_ORDER", "Remboursements cumulés supérieurs au montant payé");
      reserve = reserveRefund(this.ledger, `dispute:${d.id}`, s, final.refundMinor);
      if (reserve.kind === "SELLER_BALANCE_INSUFFICIENT")
        return fail("SELLER_RECOVERY_REQUIRED", `Solde vendeur insuffisant (manque ${reserve.shortfallMinor}) : recouvrement humain`);
    }
    d.state = "CLOSED";
    d.closedRefundMinor = final.refundMinor;
    this.gate.removeHold(d.orderId, holdKeyForDispute(d.id));
    if (d.linkedReturnId) this.gate.removeHold(d.orderId, `return:${d.linkedReturnId}`);
    return { ok: true, record: d, refundMinor: final.refundMinor, reserve };
  }
}
