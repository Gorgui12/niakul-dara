import { describe, expect, it } from "vitest";
import { SettlementBatches, computeSellerSettlement, type CommissionSnapshot } from "./index.js";

const commission: CommissionSnapshot = {
  ruleId: "default",
  ruleVersion: 1,
  rateBps: 1000,
  fixedMinor: 0,
  basis: "ITEM_SUBTOTAL",
  currency: "XOF",
  basisMinor: 10_000,
  commissionMinor: 1000,
  sellerShareMinor: 9000,
  computedAt: 1000,
};

describe("règlement vendeur — calcul", () => {
  it("calcule un net dû cohérent avec la somme des lignes", () => {
    const settlement = computeSellerSettlement({
      currency: "XOF",
      itemSubtotalMinor: 10_000,
      sellerDiscountMinor: 0,
      commission,
      deliveryCollectedMinor: 500,
      deliveryBorneBySellerMinor: 200,
      refundsMinor: 0,
    });
    expect(settlement.netDueMinor).toBe(9300);
    expect(settlement.lines.reduce((sum, l) => sum + l.amountMinor, 0)).toBe(settlement.netDueMinor);
  });

  it("déduit les remboursements et réintègre la commission annulée", () => {
    const settlement = computeSellerSettlement({
      currency: "XOF",
      itemSubtotalMinor: 10_000,
      sellerDiscountMinor: 0,
      commission,
      deliveryCollectedMinor: 0,
      deliveryBorneBySellerMinor: 0,
      refundsMinor: 4000,
      returnsCommissionReversedMinor: 400,
    });
    expect(settlement.netDueMinor).toBe(9000 - 4000 + 400);
  });

  it("refuse une incohérence de devise", () => {
    expect(() =>
      computeSellerSettlement({
        currency: "EUR",
        itemSubtotalMinor: 10_000,
        sellerDiscountMinor: 0,
        commission,
        deliveryCollectedMinor: 0,
        deliveryBorneBySellerMinor: 0,
        refundsMinor: 0,
      }),
    ).toThrow();
  });
});

describe("règlement vendeur — lots", () => {
  function make(threshold?: number) {
    return new SettlementBatches(threshold !== undefined ? { approvalThresholdMinor: threshold } : {});
  }

  it("auto-approuve en dessous du seuil et exige une validation au-dessus", () => {
    const batches = make(10_000);
    const small = batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    expect(small.status).toBe("APPROVED");
    const big = batches.create({ id: "b2", sellerId: "s", currency: "XOF", itemIds: ["i2"], settlementTotalMinor: 20_000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    expect(big.status).toBe("PENDING_APPROVAL");
  });

  it("applique la règle des quatre yeux", () => {
    const batches = make(0);
    batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    expect(() => batches.approve("b1", "u1", 2)).toThrow();
    const approved = batches.approve("b1", "u2", 2);
    expect(approved.status).toBe("APPROVED");
    expect(approved.approvedBy).toBe("u2");
  });

  it("ne paie jamais avant transmission", () => {
    const batches = make();
    batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    expect(() => batches.markPaid("b1", "ref", 3)).toThrow();
    batches.transmit("b1", 3);
    expect(batches.markPaid("b1", "psp-123", 4).status).toBe("PAID");
  });

  it("interdit qu'un item soit reversé dans deux lots", () => {
    const batches = make(0);
    batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    expect(() =>
      batches.create({ id: "b2", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 2 }),
    ).toThrow();
    expect(batches.claimsFor("i1")).toBe("b1");
  });

  it("libère un item lorsqu'un lot est annulé", () => {
    const batches = make(0);
    batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    batches.cancel("b1");
    expect(batches.claimsFor("i1")).toBeNull();
    expect(() =>
      batches.create({ id: "b2", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 2 }),
    ).not.toThrow();
  });

  it("permet une relance après échec, jamais après paiement", () => {
    const batches = make();
    batches.create({ id: "b1", sellerId: "s", currency: "XOF", itemIds: ["i1"], settlementTotalMinor: 5000, deductionsMinor: 0, createdBy: "u1", createdAt: 1 });
    batches.transmit("b1", 2);
    batches.markFailed("b1", "timeout");
    expect(batches.retry("b1").status).toBe("APPROVED");
    batches.transmit("b1", 3);
    batches.markPaid("b1", "psp", 4);
    expect(() => batches.retry("b1")).toThrow();
  });
});
