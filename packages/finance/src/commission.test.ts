import { describe, expect, it } from "vitest";
import { CommissionRules, commissionBaseMinor, computeCommission, type CommissionRule } from "./index.js";

const base: CommissionRule = {
  id: "default",
  version: 1,
  effectiveFrom: 0,
  rateBps: 1000,
  fixedMinor: 0,
  currency: "XOF",
  basis: "ITEM_SUBTOTAL",
  scope: {},
};

describe("commission — calcul", () => {
  it("applique le taux avec arrondi bas et part vendeur exacte", () => {
    const snapshot = computeCommission(10_000, base, 1000);
    expect(snapshot.commissionMinor).toBe(1000);
    expect(snapshot.sellerShareMinor).toBe(9000);
    expect(snapshot.commissionMinor + snapshot.sellerShareMinor).toBe(10_000);
  });

  it("ajoute la part fixe sans jamais dépasser l'assiette", () => {
    const snapshot = computeCommission(100, { ...base, rateBps: 10_000, fixedMinor: 50 }, 1000);
    expect(snapshot.commissionMinor).toBe(100);
    expect(snapshot.sellerShareMinor).toBe(0);
  });

  it("inclut la livraison dans l'assiette si la règle le prévoit", () => {
    const rule: CommissionRule = { ...base, basis: "ITEM_PLUS_DELIVERY" };
    expect(commissionBaseMinor(10_000, 500, rule)).toBe(10_500);
    expect(commissionBaseMinor(10_000, 500, base)).toBe(10_000);
  });
});

describe("commission — registre versionné", () => {
  it("résout la règle par défaut applicable", () => {
    const rules = new CommissionRules([base]);
    expect(rules.resolve({ at: 1000, currency: "XOF" }).id).toBe("default");
  });

  it("préfère la règle la plus spécifique (boutique)", () => {
    const storeRule: CommissionRule = { ...base, id: "store_a", version: 1, rateBps: 500, scope: { storeId: "A" } };
    const rules = new CommissionRules([base, storeRule]);
    expect(rules.resolve({ at: 1000, currency: "XOF", storeId: "A" }).id).toBe("store_a");
    expect(rules.resolve({ at: 1000, currency: "XOF", storeId: "B" }).id).toBe("default");
  });

  it("utilise la version la plus récente en vigueur", () => {
    const v2: CommissionRule = { ...base, version: 2, rateBps: 800, effectiveFrom: 5000 };
    const rules = new CommissionRules([base, v2]);
    expect(rules.resolve({ at: 4000, currency: "XOF" }).version).toBe(1);
    expect(rules.resolve({ at: 6000, currency: "XOF" }).version).toBe(2);
  });

  it("échoue si aucune règle n'est applicable", () => {
    const rules = new CommissionRules([{ ...base, currency: "EUR" }]);
    expect(() => rules.resolve({ at: 1000, currency: "XOF" })).toThrow();
  });

  it("produit un instantané immuable", () => {
    const rules = new CommissionRules([base]);
    const snapshot = rules.snapshotFor(10_000, { at: 1000, currency: "XOF" });
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(snapshot.ruleId).toBe("default");
  });
});
