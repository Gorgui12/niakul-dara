import { Ledger } from "@nakul/ledger";
import { describe, expect, it } from "vitest";
import {
  DisputeService,
  PayoutGate,
  RefundRegistry,
  ReturnService,
  holdForReconciliation,
  releaseFunds,
  reserveRefund,
  type SettlementInfo,
} from "./index.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 10, 12, 0, 0);

function setup(opts: { sellerPending?: number; sellerAvailable?: number } = {}) {
  let now = T0;
  const ledger = new Ledger();
  const gate = new PayoutGate();
  const registry = new RefundRegistry();
  const settlement: SettlementInfo = { orderId: "o1", sellerId: "s1", currency: "XOF", grossMinor: 100_000, commissionMinor: 10_000 };
  // Livraison faite : fonds répartis (vendeur 90 000, commission 10 000).
  ledger.post({
    idempotencyKey: "cap", currency: "XOF", description: "capture", reference: "o1",
    postings: [
      { account: "PSP_CLEARING", side: "DEBIT", amount: 100_000 },
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: 100_000, ownerId: "o1" },
    ],
  });
  ledger.post({
    idempotencyKey: "deliv", currency: "XOF", description: "livraison", reference: "o1",
    postings: [
      { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: 100_000, ownerId: "o1" },
      { account: "SELLER_PENDING", side: "CREDIT", amount: opts.sellerPending ?? 90_000, ownerId: "s1" },
      ...(opts.sellerAvailable ? [{ account: "SELLER_AVAILABLE" as const, side: "CREDIT" as const, amount: opts.sellerAvailable, ownerId: "s1" }] : []),
      { account: "PLATFORM_COMMISSION", side: "CREDIT", amount: 10_000 },
    ].filter(Boolean) as never,
  });
  const lookup = (id: string) => (id === "o1" ? settlement : undefined);
  const clock = () => now;
  const returns = new ReturnService(ledger, gate, registry, lookup, { returnWindowMs: 7 * DAY, inspectionWindowMs: 3 * DAY, escalationWindowMs: 2 * DAY }, clock);
  const disputes = new DisputeService(ledger, gate, registry, lookup, { appealWindowMs: 3 * DAY, ceilingMinor: { AGENT: 50_000, SENIOR: 200_000 }, fourEyesMinor: 80_000 }, clock);
  return { ledger, gate, registry, settlement, returns, disputes, advance: (ms: number) => (now += ms) };
}

describe("verrou de reversement", () => {
  it("bloque la libération tant qu'un verrou existe, puis libère une seule fois", () => {
    const { ledger, gate } = setup();
    const input = { orderId: "o1", sellerId: "s1", amountMinor: 90_000, currency: "XOF" };
    holdForReconciliation(gate, ["o1"]);
    expect(releaseFunds(ledger, gate, input)).toEqual({ released: false, reason: "ON_HOLD", holds: ["reconciliation"] });
    gate.removeHold("o1", "reconciliation");
    expect(releaseFunds(ledger, gate, input)).toEqual({ released: true, created: true });
    expect(releaseFunds(ledger, gate, input)).toEqual({ released: true, created: false });
    expect(ledger.balance("SELLER_AVAILABLE", "s1")).toBe(90_000);
    expect(ledger.balance("SELLER_PENDING", "s1")).toBe(0);
  });
  it("refuse si le solde en attente est insuffisant", () => {
    const { ledger, gate } = setup({ sellerPending: 90_000 });
    expect(releaseFunds(ledger, gate, { orderId: "o1", sellerId: "s1", amountMinor: 95_000, currency: "XOF" })).toEqual({ released: false, reason: "INSUFFICIENT_PENDING" });
  });
});

describe("réserve de remboursement", () => {
  it("inverse la répartition proportionnellement et rend les fonds clients", () => {
    const { ledger, settlement } = setup();
    const r = reserveRefund(ledger, "k1", settlement, 50_000);
    expect(r).toMatchObject({ kind: "RESERVED", sellerPartMinor: 45_000, commissionPartMinor: 5_000, replayed: false });
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(50_000);
    expect(ledger.balance("SELLER_PENDING", "s1")).toBe(45_000);
    expect(ledger.balance("PLATFORM_COMMISSION")).toBe(5_000);
    expect(ledger.isBalanced()).toBe(true);
  });
  it("est idempotent et rejoue le même résultat", () => {
    const { ledger, settlement } = setup();
    reserveRefund(ledger, "k1", settlement, 50_000);
    const again = reserveRefund(ledger, "k1", settlement, 50_000);
    expect(again).toMatchObject({ kind: "RESERVED", replayed: true, sellerPartMinor: 45_000, commissionPartMinor: 5_000 });
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(50_000);
  });
  it("ne poste rien si le solde vendeur est insuffisant", () => {
    const { ledger, settlement } = setup({ sellerPending: 90_000 });
    ledger.post({
      idempotencyKey: "payout", currency: "XOF", description: "retrait",
      postings: [
        { account: "SELLER_PENDING", side: "DEBIT", amount: 80_000, ownerId: "s1" },
        { account: "PLATFORM_CASH", side: "CREDIT", amount: 80_000 },
      ],
    });
    const n = ledger.list().length;
    const r = reserveRefund(ledger, "k2", settlement, 100_000);
    expect(r).toEqual({ kind: "SELLER_BALANCE_INSUFFICIENT", shortfallMinor: 80_000 });
    expect(ledger.list()).toHaveLength(n);
  });
  it("prélève sur le disponible si l'attente ne suffit pas", () => {
    const { ledger, settlement } = setup({ sellerPending: 40_000, sellerAvailable: 50_000 });
    const r = reserveRefund(ledger, "k3", settlement, 100_000);
    expect(r.kind).toBe("RESERVED");
    expect(ledger.balance("SELLER_PENDING", "s1")).toBe(0);
    expect(ledger.balance("SELLER_AVAILABLE", "s1")).toBe(0);
  });
  it("NOT_NEEDED si les fonds clients sont encore en attente", () => {
    const ledger = new Ledger();
    ledger.post({ idempotencyKey: "c", currency: "XOF", description: "c", postings: [
      { account: "PSP_CLEARING", side: "DEBIT", amount: 1000 },
      { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: 1000, ownerId: "o9" },
    ] });
    expect(reserveRefund(ledger, "k", { orderId: "o9", sellerId: "s", currency: "XOF", grossMinor: 1000, commissionMinor: 100 }, 500)).toEqual({ kind: "NOT_NEEDED" });
  });
  it("refuse un montant supérieur à la commande", () => {
    const { ledger, settlement } = setup();
    expect(() => reserveRefund(ledger, "k", settlement, 100_001)).toThrow(RangeError);
  });
});

describe("retours", () => {
  const req = { returnId: "r1", orderId: "o1", deliveredAt: T0, reason: "Défaut", refundableMinor: 100_000 };

  it("parcours complet : demande → approbation → transit → réception → remboursement", () => {
    const { returns, gate, ledger } = setup();
    expect(returns.request(req, "CUSTOMER").ok).toBe(true);
    expect(gate.canRelease("o1")).toBe(false);
    expect(returns.decide("r1", "SELLER", true).ok).toBe(true);
    expect(returns.markShipped("r1", "CARRIER").ok).toBe(true);
    expect(returns.markReceived("r1", "CARRIER").ok).toBe(true);
    expect(returns.inspect("r1", "SELLER", { kind: "FULL" }).ok).toBe(true);
    const started = returns.startRefund("r1");
    expect(started).toMatchObject({ ok: true, amountMinor: 100_000 });
    expect(returns.startRefund("r1")).toMatchObject({ ok: true, amountMinor: 100_000 });
    expect(ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(100_000);
    expect(gate.canRelease("o1")).toBe(false);
    expect(returns.confirmRefunded("r1").ok).toBe(true);
    expect(gate.canRelease("o1")).toBe(true);
  });
  it("refuse hors délai, article non retournable, montant excessif, motif vide, mauvais acteur", () => {
    const { returns, advance } = setup();
    expect(returns.request({ ...req, nonReturnable: true }, "CUSTOMER")).toMatchObject({ code: "NOT_RETURNABLE" });
    expect(returns.request({ ...req, refundableMinor: 200_000 }, "CUSTOMER")).toMatchObject({ code: "REFUND_EXCEEDS_ORDER" });
    expect(returns.request({ ...req, reason: " " }, "CUSTOMER")).toMatchObject({ code: "INVALID_INPUT" });
    expect(returns.request(req, "SELLER")).toMatchObject({ code: "NOT_ALLOWED" });
    advance(8 * DAY);
    expect(returns.request(req, "CUSTOMER")).toMatchObject({ code: "WINDOW_EXPIRED" });
  });
  it("le client ne peut pas approuver son propre retour ; un refus doit être motivé", () => {
    const { returns } = setup();
    returns.request(req, "CUSTOMER");
    expect(returns.decide("r1", "CUSTOMER", true)).toMatchObject({ code: "NOT_ALLOWED" });
    expect(returns.decide("r1", "SELLER", false)).toMatchObject({ code: "INVALID_INPUT" });
  });
  it("respecte l'ordre des états", () => {
    const { returns } = setup();
    returns.request(req, "CUSTOMER");
    expect(returns.markShipped("r1", "CARRIER")).toMatchObject({ code: "INVALID_STATE" });
    expect(returns.inspect("r1", "SELLER", { kind: "FULL" })).toMatchObject({ code: "INVALID_STATE" });
    expect(returns.startRefund("r1")).toMatchObject({ code: "INVALID_STATE" });
  });
  it("remboursement partiel motivé", () => {
    const { returns } = setup();
    returns.request(req, "CUSTOMER");
    returns.decide("r1", "SELLER", true);
    returns.markShipped("r1", "SYSTEM");
    returns.markReceived("r1", "SYSTEM");
    expect(returns.inspect("r1", "SELLER", { kind: "PARTIAL", refundMinor: 100_000, note: "x" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(returns.inspect("r1", "SELLER", { kind: "PARTIAL", refundMinor: 60_000, note: "Usé" }).ok).toBe(true);
    expect(returns.startRefund("r1")).toMatchObject({ ok: true, amountMinor: 60_000 });
  });
  it("vendeur silencieux : acceptation automatique après le délai seulement", () => {
    const { returns, advance } = setup();
    returns.request(req, "CUSTOMER");
    returns.decide("r1", "SELLER", true);
    returns.markShipped("r1", "SYSTEM");
    returns.markReceived("r1", "SYSTEM");
    expect(returns.autoAcceptIfSellerSilent("r1")).toMatchObject({ code: "INVALID_STATE" });
    advance(3 * DAY);
    expect(returns.autoAcceptIfSellerSilent("r1")).toMatchObject({ ok: true });
    expect(returns.get("r1")?.refundMinor).toBe(100_000);
  });
  it("refus : escalade dans le délai, ou clôture sans contestation qui lève le verrou", () => {
    const a = setup();
    a.returns.request(req, "CUSTOMER");
    a.returns.decide("r1", "SELLER", false, "Hors garantie");
    expect(a.returns.closeUncontested("r1")).toMatchObject({ code: "INVALID_STATE" });
    a.advance(2 * DAY);
    expect(a.returns.closeUncontested("r1")).toMatchObject({ ok: true });
    expect(a.gate.canRelease("o1")).toBe(true);

    const b = setup();
    b.returns.request(req, "CUSTOMER");
    b.returns.decide("r1", "SELLER", false, "Hors garantie");
    expect(b.returns.escalate("r1", "CUSTOMER")).toMatchObject({ ok: true });
    expect(b.gate.canRelease("o1")).toBe(false);
    b.advance(3 * DAY);
    const c = setup();
    c.returns.request(req, "CUSTOMER");
    c.returns.decide("r1", "SELLER", false, "x");
    c.advance(3 * DAY);
    expect(c.returns.escalate("r1", "CUSTOMER")).toMatchObject({ code: "WINDOW_EXPIRED" });
  });
  it("recouvrement humain si le solde vendeur est insuffisant : l'état ne change pas", () => {
    const { returns, ledger } = setup();
    ledger.post({ idempotencyKey: "p", currency: "XOF", description: "retrait", postings: [
      { account: "SELLER_PENDING", side: "DEBIT", amount: 90_000, ownerId: "s1" },
      { account: "PLATFORM_CASH", side: "CREDIT", amount: 90_000 },
    ] });
    returns.request(req, "CUSTOMER");
    returns.decide("r1", "SELLER", true);
    returns.markShipped("r1", "SYSTEM");
    returns.markReceived("r1", "SYSTEM");
    returns.inspect("r1", "SELLER", { kind: "FULL" });
    expect(returns.startRefund("r1")).toMatchObject({ code: "SELLER_RECOVERY_REQUIRED" });
    expect(returns.get("r1")?.state).toBe("ACCEPTED");
  });
  it("demande idempotente par returnId", () => {
    const { returns } = setup();
    const a = returns.request(req, "CUSTOMER");
    const b = returns.request(req, "CUSTOMER");
    expect(a.ok && b.ok && a.record === b.record).toBe(true);
  });
});

describe("litiges", () => {
  const admin = { id: "adm", role: "ADMIN" as const };
  const senior = { id: "sen", role: "SENIOR" as const };
  const senior2 = { id: "sen2", role: "SENIOR" as const };
  const agent = { id: "ag", role: "AGENT" as const };

  function underReview() {
    const s = setup();
    s.disputes.open({ disputeId: "d1", orderId: "o1", openedBy: "CUSTOMER", claimedMinor: 100_000 });
    s.disputes.addEvidence("d1", { by: "CUSTOMER", kind: "PHOTO", ref: "p.jpg" });
    s.disputes.closeEvidence("d1");
    return s;
  }

  it("pose un verrou à l'ouverture ; exige une preuve avant examen", () => {
    const s = setup();
    s.disputes.open({ disputeId: "d1", orderId: "o1", openedBy: "CUSTOMER", claimedMinor: 100_000 });
    expect(s.gate.canRelease("o1")).toBe(false);
    expect(s.disputes.closeEvidence("d1")).toMatchObject({ code: "NO_EVIDENCE" });
    expect(s.disputes.open({ disputeId: "d2", orderId: "zz", openedBy: "CUSTOMER", claimedMinor: 1 })).toMatchObject({ code: "UNKNOWN" });
  });
  it("l'IA propose mais ne décide jamais", () => {
    const s = underReview();
    expect(s.disputes.propose("d1", { outcome: "CUSTOMER_FAVOR", refundMinor: 40_000, rationale: "photos" }).ok).toBe(true);
    expect(s.disputes.get("d1")?.decision).toBeNull();
    expect(s.disputes.decide("d1", { id: "bot", role: "AI" }, "CUSTOMER_FAVOR", 40_000)).toMatchObject({ code: "AI_CANNOT_DECIDE" });
    expect(s.disputes.get("d1")?.state).toBe("UNDER_REVIEW");
  });
  it("plafonds par rôle", () => {
    const s = underReview();
    expect(s.disputes.decide("d1", agent, "CUSTOMER_FAVOR", 60_000)).toMatchObject({ code: "ABOVE_AUTHORITY" });
    expect(s.disputes.decide("d1", agent, "CUSTOMER_FAVOR", 40_000)).toMatchObject({ ok: true });
  });
  it("quatre yeux au-delà du seuil : approbateur différent et SENIOR+", () => {
    const s = underReview();
    s.disputes.decide("d1", senior, "CUSTOMER_FAVOR", 100_000);
    expect(s.disputes.get("d1")?.state).toBe("UNDER_REVIEW");
    expect(s.disputes.approve("d1", senior)).toMatchObject({ code: "SAME_PERSON" });
    expect(s.disputes.approve("d1", agent)).toMatchObject({ code: "ABOVE_AUTHORITY" });
    expect(s.disputes.approve("d1", senior2)).toMatchObject({ ok: true });
    expect(s.disputes.get("d1")?.state).toBe("DECIDED");
  });
  it("incohérences de décision refusées", () => {
    const s = underReview();
    expect(s.disputes.decide("d1", admin, "SELLER_FAVOR", 10)).toMatchObject({ code: "INVALID_INPUT" });
    expect(s.disputes.decide("d1", admin, "SPLIT", 0)).toMatchObject({ code: "INVALID_INPUT" });
    expect(s.disputes.decide("d1", admin, "CUSTOMER_FAVOR", 100_001)).toMatchObject({ code: "REFUND_EXCEEDS_ORDER" });
  });
  it("aucun remboursement avant la fin du délai d'appel ; clôture ensuite, idempotente", () => {
    const s = underReview();
    s.disputes.decide("d1", agent, "CUSTOMER_FAVOR", 40_000);
    expect(s.disputes.close("d1")).toMatchObject({ code: "NOT_FINAL" });
    expect(s.ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(0);
    s.advance(3 * DAY);
    const closed = s.disputes.close("d1");
    expect(closed).toMatchObject({ ok: true, refundMinor: 40_000 });
    expect(s.ledger.balance("CUSTOMER_FUNDS_HELD", "o1")).toBe(40_000);
    expect(s.gate.canRelease("o1")).toBe(true);
    expect(s.disputes.close("d1")).toMatchObject({ ok: true, refundMinor: 40_000 });
    expect(s.ledger.isBalanced()).toBe(true);
  });
  it("décision en faveur du vendeur : clôture sans écriture, verrou levé", () => {
    const s = underReview();
    s.disputes.decide("d1", agent, "SELLER_FAVOR", 0);
    s.advance(3 * DAY);
    const n = s.ledger.list().length;
    expect(s.disputes.close("d1")).toMatchObject({ ok: true, refundMinor: 0, reserve: null });
    expect(s.ledger.list()).toHaveLength(n);
    expect(s.gate.canRelease("o1")).toBe(true);
  });
  it("appel : une seule fois, dans le délai, réviseur différent, puis clôture immédiate", () => {
    const s = underReview();
    s.disputes.decide("d1", agent, "SELLER_FAVOR", 0);
    expect(s.disputes.appeal("d1", "OPERATOR")).toMatchObject({ code: "NOT_ALLOWED" });
    expect(s.disputes.appeal("d1", "CUSTOMER")).toMatchObject({ ok: true });
    expect(s.disputes.appeal("d1", "CUSTOMER")).toMatchObject({ code: "INVALID_STATE" });
    expect(s.disputes.close("d1")).toMatchObject({ code: "NOT_FINAL" });
    expect(s.disputes.decideAppeal("d1", agent, "CUSTOMER_FAVOR", 30_000)).toMatchObject({ code: "ABOVE_AUTHORITY" });
    expect(s.disputes.decideAppeal("d1", { id: "ag", role: "SENIOR" }, "CUSTOMER_FAVOR", 30_000)).toMatchObject({ code: "SAME_PERSON" });
    expect(s.disputes.decideAppeal("d1", senior, "CUSTOMER_FAVOR", 30_000)).toMatchObject({ ok: true });
    expect(s.disputes.close("d1")).toMatchObject({ ok: true, refundMinor: 30_000 });
  });
  it("appel hors délai refusé", () => {
    const s = underReview();
    s.disputes.decide("d1", agent, "SELLER_FAVOR", 0);
    s.advance(3 * DAY + 1);
    expect(s.disputes.appeal("d1", "CUSTOMER")).toMatchObject({ code: "APPEAL_WINDOW_CLOSED" });
  });
  it("un litige lié à un retour lève aussi le verrou du retour", () => {
    const s = setup();
    s.returns.request({ returnId: "r1", orderId: "o1", deliveredAt: T0, reason: "x", refundableMinor: 100_000 }, "CUSTOMER");
    s.returns.decide("r1", "SELLER", false, "non");
    s.returns.escalate("r1", "CUSTOMER");
    s.disputes.open({ disputeId: "d1", orderId: "o1", openedBy: "CUSTOMER", claimedMinor: 100_000, linkedReturnId: "r1" });
    s.disputes.addEvidence("d1", { by: "CUSTOMER", kind: "PHOTO", ref: "a" });
    s.disputes.closeEvidence("d1");
    s.disputes.decide("d1", agent, "SELLER_FAVOR", 0);
    s.advance(3 * DAY);
    s.disputes.close("d1");
    expect(s.gate.canRelease("o1")).toBe(true);
  });
  it("jamais plus que le montant payé, tous remboursements confondus", () => {
    const s = setup();
    s.returns.request({ returnId: "r1", orderId: "o1", deliveredAt: T0, reason: "x", refundableMinor: 70_000 }, "CUSTOMER");
    s.returns.decide("r1", "SELLER", true);
    s.returns.markShipped("r1", "SYSTEM");
    s.returns.markReceived("r1", "SYSTEM");
    s.returns.inspect("r1", "SELLER", { kind: "FULL" });
    expect(s.returns.startRefund("r1")).toMatchObject({ ok: true });
    s.disputes.open({ disputeId: "d1", orderId: "o1", openedBy: "CUSTOMER", claimedMinor: 50_000 });
    s.disputes.addEvidence("d1", { by: "CUSTOMER", kind: "MESSAGE", ref: "m" });
    s.disputes.closeEvidence("d1");
    s.disputes.decide("d1", senior, "CUSTOMER_FAVOR", 50_000);
    s.advance(3 * DAY);
    expect(s.disputes.close("d1")).toMatchObject({ code: "REFUND_EXCEEDS_ORDER" });
    expect(s.disputes.get("d1")?.state).toBe("DECIDED");
  });
});
