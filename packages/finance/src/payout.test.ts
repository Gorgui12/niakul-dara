import { describe, expect, it } from "vitest";
import { payoutEligibility } from "./index.js";

describe("éligibilité au reversement", () => {
  it("est éligible une fois la livraison confirmée et la fenêtre de retour écoulée", () => {
    const result = payoutEligibility({
      orderPaid: true,
      deliveredAt: 0,
      now: 8 * 24 * 3600 * 1000,
      returnWindowDays: 7,
      openDispute: false,
      amountDueMinor: 5000,
      minPayoutMinor: 0,
      sellerVerified: true,
    });
    expect(result.eligible).toBe(true);
    expect(result.reasons).toHaveLength(0);
  });

  it("retient le règlement pendant la fenêtre de retour", () => {
    const result = payoutEligibility({
      orderPaid: true,
      deliveredAt: 0,
      now: 1,
      returnWindowDays: 7,
      openDispute: false,
      amountDueMinor: 5000,
      minPayoutMinor: 0,
      sellerVerified: true,
    });
    expect(result.eligible).toBe(false);
  });

  it("refuse un litige en cours", () => {
    const result = payoutEligibility({ orderPaid: true, now: 10, returnWindowDays: 7, openDispute: true, amountDueMinor: 5000, minPayoutMinor: 0, sellerVerified: true });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toContain("Litige en cours");
  });

  it("refuse un vendeur non vérifié ou un montant sous le minimum", () => {
    const result = payoutEligibility({ orderPaid: true, now: 10, returnWindowDays: 7, openDispute: false, amountDueMinor: 100, minPayoutMinor: 1000, sellerVerified: false });
    expect(result.eligible).toBe(false);
    expect(result.reasons.length).toBeGreaterThanOrEqual(2);
  });
});
