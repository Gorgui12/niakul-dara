import { describe, expect, it } from "vitest";
import {
  type Product,
  fromMillimeters,
  makeDimensions,
  placeability,
  placeableRatio,
  toMillimeters,
} from "./index.js";

const canape: Product = {
  id: "p1",
  storeId: "s1",
  title: "Canapé 3 places",
  categoryId: "salon",
  spatialKind: "FURNITURE",
  variants: [
    {
      id: "v1",
      sku: "CAN-3P-GRIS",
      priceMinor: 250_000,
      currency: "XOF",
      dimensions: makeDimensions({ length: 210, width: 90, height: 85, unit: "cm", weightGrams: 45_000 }),
      anchor: "FLOOR",
      modelStatus: "GENERIC",
    },
    { id: "v2", sku: "CAN-3P-BEIGE", priceMinor: 255_000, currency: "XOF", modelStatus: "NONE" },
  ],
};

describe("unités", () => {
  it("convertit en millimètres entiers", () => {
    expect(toMillimeters(2.1, "m")).toBe(2100);
    expect(toMillimeters(90, "cm")).toBe(900);
    expect(toMillimeters(15.5, "mm")).toBe(16);
  });

  it("refuse longueurs nulles, négatives ou non finies", () => {
    expect(() => toMillimeters(0, "cm")).toThrow(RangeError);
    expect(() => toMillimeters(-3, "m")).toThrow(RangeError);
    expect(() => toMillimeters(Number.NaN, "m")).toThrow(RangeError);
  });

  it("reconvertit sans perte pour les valeurs courantes", () => {
    expect(fromMillimeters(toMillimeters(210, "cm"), "cm")).toBe(210);
  });
});

describe("dimensions", () => {
  it("stocke tout en mm et refuse un poids invalide", () => {
    const d = makeDimensions({ length: 2, width: 1, height: 1, unit: "m", weightGrams: 1000 });
    expect(d.lengthMm).toBe(2000);
    expect(() => makeDimensions({ length: 1, width: 1, height: 1, unit: "m", weightGrams: 1.5 })).toThrow(RangeError);
  });
});

describe("plaçabilité", () => {
  it("un meuble avec dimensions et ancrage est plaçable", () => {
    expect(placeability(canape, canape.variants[0]!)).toEqual({ placeable: true, reason: "OK" });
  });

  it("une variante sans dimensions n'est pas plaçable", () => {
    expect(placeability(canape, canape.variants[1]!)).toEqual({ placeable: false, reason: "MISSING_DIMENSIONS" });
  });

  it("les matériaux en vrac ne sont pas posés comme objets", () => {
    const ciment: Product = { ...canape, id: "p2", spatialKind: "BULK_MATERIAL" };
    expect(placeability(ciment, ciment.variants[0]!).reason).toBe("NOT_PLACEABLE_KIND");
  });

  it("calcule le taux de variantes plaçables du catalogue pilote", () => {
    expect(placeableRatio([canape])).toBe(0.5);
    expect(placeableRatio([])).toBe(0);
  });
});
