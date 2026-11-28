import { Ledger } from "@nakul/ledger";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeProvider, PaymentService, type ProviderEvent, type StatementLine, reconcile } from "./index.js";

const NOW = Date.UTC(2026, 9, 10, 12, 0, 0);

let provider: FakeProvider;
let service: PaymentService;
let n = 0;

function pay(orderId: string, ref: string, amount: number) {
  service.initiate({ paymentId: `pay_${orderId}`, orderId, amount, currency: "XOF", providerReference: ref, now: NOW, ttlMinutes: 15 });
}

function webhook(type: ProviderEvent["type"], ref: string, amount: number) {
  n += 1;
  const { body, signature } = provider.signedWebhook({
    providerEventId: `e_${n}`,
    type,
    providerReference: ref,
    amount,
    currency: "XOF",
    sequence: n,
    occurredAt: new Date(NOW).toISOString(),
  });
  return service.handleWebhook(body, signature);
}

const capture = (ref: string, amount: number, extra: Partial<StatementLine> = {}): StatementLine => ({
  providerReference: ref,
  kind: "CAPTURE",
  amount,
  currency: "XOF",
  ...extra,
});

beforeEach(() => {
  provider = new FakeProvider("secret");
  service = new PaymentService(new Ledger(), provider);
  n = 0;
  pay("o1", "ref1", 100_000);
  pay("o2", "ref2", 50_000);
  webhook("payment.succeeded", "ref1", 100_000);
  webhook("payment.succeeded", "ref2", 50_000);
});

describe("réconciliation relevé prestataire ↔ ledger", () => {
  it("aucun écart quand tout correspond", () => {
    const report = reconcile(service, [capture("ref1", 100_000), capture("ref2", 50_000)]);
    expect(report.matched).toBe(2);
    expect(report.discrepancies).toHaveLength(0);
    expect(report.blockedOrderIds).toHaveLength(0);
  });

  it("détecte un écart de montant et bloque la commande concernée", () => {
    const report = reconcile(service, [capture("ref1", 90_000), capture("ref2", 50_000)]);
    expect(report.discrepancies).toHaveLength(1);
    expect(report.discrepancies[0]).toMatchObject({ kind: "AMOUNT_MISMATCH", expected: 100_000, actual: 90_000, status: "OPEN", owner: null });
    expect(report.blockedOrderIds).toEqual(["o1"]);
  });

  it("détecte une ligne dupliquée au relevé", () => {
    const report = reconcile(service, [capture("ref1", 100_000), capture("ref1", 100_000), capture("ref2", 50_000)]);
    expect(report.discrepancies.map((d) => d.kind)).toContain("DUPLICATE_LINE");
  });

  it("détecte une capture au relevé jamais comptabilisée (inconnue ou non confirmée)", () => {
    pay("o3", "ref3", 20_000); // jamais confirmé
    const report = reconcile(service, [
      capture("ref1", 100_000),
      capture("ref2", 50_000),
      capture("ref3", 20_000),
      capture("ref_fantome", 7_000),
    ]);
    const kinds = report.discrepancies.map((d) => `${d.kind}:${d.providerReference}`);
    expect(kinds).toContain("MISSING_IN_LEDGER:ref3");
    expect(kinds).toContain("MISSING_IN_LEDGER:ref_fantome");
  });

  it("détecte une capture comptabilisée absente du relevé", () => {
    const report = reconcile(service, [capture("ref1", 100_000)]);
    expect(report.discrepancies).toEqual([
      expect.objectContaining({ kind: "MISSING_IN_STATEMENT", providerReference: "ref2", orderId: "o2" }),
    ]);
  });

  it("détecte des frais inattendus, et accepte les frais attendus", () => {
    const withFee = [capture("ref1", 100_000, { feeAmount: 1_500 }), capture("ref2", 50_000, { feeAmount: 750 })];
    expect(reconcile(service, withFee, { expectedFeeBps: 150 }).discrepancies).toHaveLength(0);
    const odd = reconcile(service, [capture("ref1", 100_000, { feeAmount: 4_000 }), capture("ref2", 50_000)], { expectedFeeBps: 0 });
    expect(odd.discrepancies).toEqual([expect.objectContaining({ kind: "UNEXPECTED_FEE", providerReference: "ref1", expected: 0, actual: 4_000 })]);
  });

  it("rapproche les remboursements cumulés", () => {
    webhook("payment.refunded", "ref1", 30_000);
    webhook("payment.refunded", "ref1", 20_000);
    const ok = reconcile(service, [
      capture("ref1", 100_000),
      capture("ref2", 50_000),
      { providerReference: "ref1", kind: "REFUND", amount: 30_000, currency: "XOF" },
      { providerReference: "ref1", kind: "REFUND", amount: 20_000, currency: "XOF" },
    ]);
    expect(ok.discrepancies).toHaveLength(0);

    const ko = reconcile(service, [
      capture("ref1", 100_000),
      capture("ref2", 50_000),
      { providerReference: "ref1", kind: "REFUND", amount: 30_000, currency: "XOF" },
    ]);
    expect(ko.discrepancies).toEqual([expect.objectContaining({ kind: "AMOUNT_MISMATCH", expected: 50_000, actual: 30_000 })]);
  });
});
