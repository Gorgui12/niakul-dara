import { describe, expect, it } from "vitest";
import { Inventory, InventoryError } from "./index.js";

function withStock(qty: number) {
  const inv = new Inventory();
  inv.setOnHand("v1", qty);
  return inv;
}

describe("Inventory", () => {
  it("dernier article : un seul des deux acheteurs réussit, l'autre reçoit une erreur claire", () => {
    const inv = withStock(1);
    inv.reserve("res_A", "v1", 1);
    expect(() => inv.reserve("res_B", "v1", 1)).toThrowError(InventoryError);
    try {
      inv.reserve("res_B", "v1", 1);
    } catch (e) {
      expect((e as InventoryError).code).toBe("INSUFFICIENT_STOCK");
    }
    expect(inv.available("v1")).toBe(0);
  });

  it("rejouer la même réservation ne réserve pas deux fois (idempotence)", () => {
    const inv = withStock(5);
    inv.reserve("res_A", "v1", 2);
    inv.reserve("res_A", "v1", 2);
    expect(inv.available("v1")).toBe(3);
  });

  it("jamais de survente sur une rafale de réservations", () => {
    const inv = withStock(10);
    let ok = 0;
    for (let i = 0; i < 25; i++) {
      try {
        inv.reserve(`res_${i}`, "v1", 1);
        ok += 1;
      } catch {
        /* stock épuisé */
      }
    }
    expect(ok).toBe(10);
    expect(inv.available("v1")).toBe(0);
  });

  it("libérer rend le stock ; libérer deux fois est sans effet", () => {
    const inv = withStock(3);
    inv.reserve("res_A", "v1", 3);
    inv.release("res_A");
    inv.release("res_A");
    expect(inv.available("v1")).toBe(3);
  });

  it("cycle complet : réserver → confirmer → valider décrémente le stock en main", () => {
    const inv = withStock(4);
    inv.reserve("res_A", "v1", 1);
    inv.confirm("res_A");
    inv.commit("res_A");
    inv.commit("res_A"); // idempotent
    expect(inv.onHand("v1")).toBe(3);
    expect(inv.available("v1")).toBe(3);
  });

  it("une réservation validée ne peut plus être libérée", () => {
    const inv = withStock(2);
    inv.reserve("res_A", "v1", 1);
    inv.confirm("res_A");
    inv.commit("res_A");
    expect(() => inv.release("res_A")).toThrow(/déjà validée/);
  });

  it("refuse les quantités invalides et les variantes inconnues", () => {
    const inv = withStock(2);
    expect(() => inv.reserve("r1", "v1", 0)).toThrow(/Quantité invalide/);
    expect(() => inv.reserve("r2", "v1", 1.5)).toThrow(/Quantité invalide/);
    expect(() => inv.reserve("r3", "inconnue", 1)).toThrow(/Variante inconnue/);
  });

  it("empêche de descendre le stock sous la quantité réservée", () => {
    const inv = withStock(5);
    inv.reserve("res_A", "v1", 4);
    expect(() => inv.setOnHand("v1", 3)).toThrowError(InventoryError);
  });
});
