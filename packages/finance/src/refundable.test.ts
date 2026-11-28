import { describe, expect, it } from "vitest";
import { maxRefundableMinor, planRefund } from "./index.js";

describe("remboursement — plafond", () => {
  it("retire déjà-remboursé et réservé sans jamais passer sous zéro", () => {
    expect(maxRefundableMinor({ capturedMinor: 10_000, alreadyRefundedMinor: 3000, reservedMinor: 2000 })).toBe(5000);
    expect(maxRefundableMinor({ capturedMinor: 1000, alreadyRefundedMinor: 2000, reservedMinor: 0 })).toBe(0);
  });
});

describe("remboursement — plan", () => {
  it("plafonne au disponible et reverse la commission au prorata", () => {
    const plan = planRefund({
      capturedMinor: 10_000,
      alreadyRefundedMinor: 0,
      reservedMinor: 0,
      requestedMinor: 20_000,
      grossMinor: 10_000,
      commissionMinor: 1000,
      refundCommission: true,
    });
    expect(plan.approvedRefundMinor).toBe(10_000);
    expect(plan.commissionReversedMinor).toBe(1000);
    expect(plan.capped).toBe(true);
  });

  it("calcule une commission partielle correcte", () => {
    const plan = planRefund({
      capturedMinor: 10_000,
      alreadyRefundedMinor: 0,
      reservedMinor: 0,
      requestedMinor: 5000,
      grossMinor: 10_000,
      commissionMinor: 1000,
      refundCommission: true,
    });
    expect(plan.approvedRefundMinor).toBe(5000);
    expect(plan.commissionReversedMinor).toBe(500);
    expect(plan.remainingRefundableMinor).toBe(5000);
  });

  it("ne reverse aucune commission si la politique l'interdit", () => {
    const plan = planRefund({
      capturedMinor: 10_000,
      alreadyRefundedMinor: 0,
      reservedMinor: 0,
      requestedMinor: 1000,
      grossMinor: 10_000,
      commissionMinor: 1000,
      refundCommission: false,
    });
    expect(plan.commissionReversedMinor).toBe(0);
  });
});
