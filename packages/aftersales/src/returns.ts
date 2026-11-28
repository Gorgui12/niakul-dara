import type { Ledger } from "@nakul/ledger";
import { PayoutGate } from "./payout-gate.js";
import { RefundRegistry } from "./refund-registry.js";
import { reserveRefund, type SettlementInfo } from "./refund-reserve.js";
import { fail, type Failure } from "./result.js";

export type ReturnState =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "IN_TRANSIT"
  | "RECEIVED"
  | "ACCEPTED"
  | "REFUSED"
  | "REFUND_PENDING"
  | "REFUNDED"
  | "DISPUTED"
  | "CLOSED";

export type ReturnActor = "CUSTOMER" | "SELLER" | "OPERATOR" | "CARRIER" | "SYSTEM";

export interface ReturnRecord {
  id: string;
  orderId: string;
  state: ReturnState;
  reason: string;
  /** Montant remboursable si retour accepté en totalité (articles, hors livraison). */
  refundableMinor: number;
  refundMinor: number | null;
  requestedAt: number;
  stateChangedAt: number;
  history: Array<{ state: ReturnState; at: number; actor: ReturnActor; note?: string }>;
}

export interface ReturnConfig {
  returnWindowMs: number;
  /** Délai laissé au vendeur pour inspecter après réception ; ensuite acceptation automatique (protège le client). */
  inspectionWindowMs: number;
  /** Délai pour escalader un refus en litige ; ensuite clôture. */
  escalationWindowMs: number;
}

export interface ReturnRequestInput {
  returnId: string;
  orderId: string;
  deliveredAt: number;
  reason: string;
  refundableMinor: number;
  nonReturnable?: boolean;
}

export type ReturnResult = { ok: true; record: ReturnRecord } | Failure;

export const holdKeyForReturn = (id: string) => `return:${id}`;

export class ReturnService {
  private readonly returns = new Map<string, ReturnRecord>();

  constructor(
    private readonly ledger: Ledger,
    private readonly gate: PayoutGate,
    private readonly registry: RefundRegistry,
    private readonly settlements: (orderId: string) => SettlementInfo | undefined,
    private readonly cfg: ReturnConfig,
    private readonly now: () => number,
  ) {}

  get(id: string): ReturnRecord | undefined {
    return this.returns.get(id);
  }

  private move(r: ReturnRecord, state: ReturnState, actor: ReturnActor, note?: string): ReturnRecord {
    const at = this.now();
    r.state = state;
    r.stateChangedAt = at;
    r.history.push({ state, at, actor, ...(note !== undefined ? { note } : {}) });
    return r;
  }

  request(input: ReturnRequestInput, actor: ReturnActor): ReturnResult {
    if (actor !== "CUSTOMER") return fail("NOT_ALLOWED", "Seul le client demande un retour");
    const existing = this.returns.get(input.returnId);
    if (existing) return { ok: true, record: existing };
    if (!input.reason.trim()) return fail("INVALID_INPUT", "Motif obligatoire");
    if (!Number.isSafeInteger(input.refundableMinor) || input.refundableMinor <= 0)
      return fail("INVALID_INPUT", "Montant remboursable invalide");
    if (input.nonReturnable) return fail("NOT_RETURNABLE", "Article non retournable");
    const s = this.settlements(input.orderId);
    if (!s) return fail("UNKNOWN", "Commande inconnue");
    if (input.refundableMinor > s.grossMinor) return fail("REFUND_EXCEEDS_ORDER", "Montant supérieur à la commande");
    if (this.now() > input.deliveredAt + this.cfg.returnWindowMs) return fail("WINDOW_EXPIRED", "Délai de retour dépassé");

    const at = this.now();
    const record: ReturnRecord = {
      id: input.returnId,
      orderId: input.orderId,
      state: "REQUESTED",
      reason: input.reason,
      refundableMinor: input.refundableMinor,
      refundMinor: null,
      requestedAt: at,
      stateChangedAt: at,
      history: [{ state: "REQUESTED", at, actor }],
    };
    this.returns.set(record.id, record);
    this.gate.addHold(input.orderId, holdKeyForReturn(record.id));
    return { ok: true, record };
  }

  private load(id: string): ReturnRecord | Failure {
    return this.returns.get(id) ?? fail("UNKNOWN", "Retour inconnu");
  }

  decide(id: string, actor: ReturnActor, approve: boolean, note?: string): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (actor !== "SELLER" && actor !== "OPERATOR") return fail("NOT_ALLOWED", "Décision réservée au vendeur ou à l'opérateur");
    if (r.state !== "REQUESTED") return fail("INVALID_STATE", `État ${r.state}`);
    if (!approve && !note?.trim()) return fail("INVALID_INPUT", "Un refus doit être motivé");
    return { ok: true, record: this.move(r, approve ? "APPROVED" : "REJECTED", actor, note) };
  }

  markShipped(id: string, actor: ReturnActor): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (actor !== "CARRIER" && actor !== "SYSTEM") return fail("NOT_ALLOWED", "Suivi transporteur uniquement");
    if (r.state !== "APPROVED") return fail("INVALID_STATE", `État ${r.state}`);
    return { ok: true, record: this.move(r, "IN_TRANSIT", actor) };
  }

  markReceived(id: string, actor: ReturnActor): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (actor !== "CARRIER" && actor !== "SYSTEM") return fail("NOT_ALLOWED", "Suivi transporteur uniquement");
    if (r.state !== "IN_TRANSIT") return fail("INVALID_STATE", `État ${r.state}`);
    return { ok: true, record: this.move(r, "RECEIVED", actor) };
  }

  inspect(
    id: string,
    actor: ReturnActor,
    outcome: { kind: "FULL" } | { kind: "PARTIAL"; refundMinor: number; note: string } | { kind: "REFUSED"; note: string },
  ): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (actor !== "SELLER" && actor !== "OPERATOR") return fail("NOT_ALLOWED", "Inspection réservée au vendeur ou à l'opérateur");
    if (r.state !== "RECEIVED") return fail("INVALID_STATE", `État ${r.state}`);
    if (outcome.kind === "REFUSED") {
      if (!outcome.note.trim()) return fail("INVALID_INPUT", "Un refus doit être motivé");
      return { ok: true, record: this.move(r, "REFUSED", actor, outcome.note) };
    }
    if (outcome.kind === "PARTIAL") {
      if (!outcome.note.trim()) return fail("INVALID_INPUT", "Un remboursement partiel doit être motivé");
      if (!Number.isSafeInteger(outcome.refundMinor) || outcome.refundMinor <= 0)
        return fail("INVALID_INPUT", "Montant invalide");
      if (outcome.refundMinor >= r.refundableMinor) return fail("INVALID_INPUT", "Un remboursement partiel doit être inférieur au total");
      r.refundMinor = outcome.refundMinor;
      return { ok: true, record: this.move(r, "ACCEPTED", actor, outcome.note) };
    }
    r.refundMinor = r.refundableMinor;
    return { ok: true, record: this.move(r, "ACCEPTED", actor) };
  }

  /** Vendeur silencieux après réception : acceptation automatique en totalité. */
  autoAcceptIfSellerSilent(id: string): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.state !== "RECEIVED") return fail("INVALID_STATE", `État ${r.state}`);
    if (this.now() < r.stateChangedAt + this.cfg.inspectionWindowMs) return fail("INVALID_STATE", "Délai d'inspection non écoulé");
    r.refundMinor = r.refundableMinor;
    return { ok: true, record: this.move(r, "ACCEPTED", "SYSTEM", "Vendeur silencieux : acceptation automatique") };
  }

  /** Autorise et réserve le remboursement. Le versement réel passe ensuite par le prestataire (payments). */
  startRefund(id: string): ({ ok: true; record: ReturnRecord; amountMinor: number } | Failure) {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.state === "REFUND_PENDING" && r.refundMinor) return { ok: true, record: r, amountMinor: r.refundMinor };
    if (r.state !== "ACCEPTED" || !r.refundMinor) return fail("INVALID_STATE", `État ${r.state}`);
    const s = this.settlements(r.orderId);
    if (!s) return fail("UNKNOWN", "Commande inconnue");
    if (!this.registry.allocate(`return:${r.id}`, r.orderId, r.refundMinor, s.grossMinor))
      return fail("REFUND_EXCEEDS_ORDER", "Remboursements cumulés supérieurs au montant payé");
    const reserve = reserveRefund(this.ledger, `return:${r.id}`, s, r.refundMinor);
    if (reserve.kind === "SELLER_BALANCE_INSUFFICIENT")
      return fail("SELLER_RECOVERY_REQUIRED", `Solde vendeur insuffisant (manque ${reserve.shortfallMinor}) : recouvrement humain`);
    return { ok: true, record: this.move(r, "REFUND_PENDING", "SYSTEM"), amountMinor: r.refundMinor };
  }

  /** Le prestataire a confirmé le remboursement : fin du cycle et levée du verrou. */
  confirmRefunded(id: string): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.state === "REFUNDED") return { ok: true, record: r };
    if (r.state !== "REFUND_PENDING") return fail("INVALID_STATE", `État ${r.state}`);
    this.gate.removeHold(r.orderId, holdKeyForReturn(r.id));
    return { ok: true, record: this.move(r, "REFUNDED", "SYSTEM") };
  }

  /** Le client conteste un refus (demande ou inspection) : le verrou reste jusqu'à la clôture du litige. */
  escalate(id: string, actor: ReturnActor): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (actor !== "CUSTOMER") return fail("NOT_ALLOWED", "Seul le client escalade");
    if (r.state !== "REJECTED" && r.state !== "REFUSED") return fail("INVALID_STATE", `État ${r.state}`);
    if (this.now() > r.stateChangedAt + this.cfg.escalationWindowMs) return fail("WINDOW_EXPIRED", "Délai d'escalade dépassé");
    return { ok: true, record: this.move(r, "DISPUTED", actor) };
  }

  /** Refus non contesté dans le délai : clôture sans remboursement et levée du verrou. */
  closeUncontested(id: string): ReturnResult {
    const r = this.load(id);
    if ("ok" in r) return r;
    if (r.state === "CLOSED") return { ok: true, record: r };
    if (r.state !== "REJECTED" && r.state !== "REFUSED") return fail("INVALID_STATE", `État ${r.state}`);
    if (this.now() < r.stateChangedAt + this.cfg.escalationWindowMs) return fail("INVALID_STATE", "Délai d'escalade en cours");
    this.gate.removeHold(r.orderId, holdKeyForReturn(r.id));
    return { ok: true, record: this.move(r, "CLOSED", "SYSTEM") };
  }
}
