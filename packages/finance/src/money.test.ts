import { describe, expect, it } from "vitest";
import {
  MoneyError,
  allocateMinor,
  assertMinor,
  assertSameCurrency,
  defaultCurrencyRegistry,
  formatMinor,
  mulBpsFloor,
} from "./index.js";

describe("money — devises", () => {
  it("connaît XOF sans décimale et EUR avec deux décimales", () => {
    expect(defaultCurrencyRegistry.get("xof").minorUnitDecimals).toBe(0);
    expect(defaultCurrencyRegistry.get("EUR").minorUnitDecimals).toBe(2);
  });

  it("refuse une devise non déclarée au lieu de deviner", () => {
    expect(() => defaultCurrencyRegistry.get("ZZZ")).toThrow(MoneyError);
  });

  it("rejette un code de devise invalide à l'enregistrement", () => {
    expect(() => defaultCurrencyRegistry.register({ code: "ab", minorUnitDecimals: 2 })).toThrow(MoneyError);
  });
});

describe("money — montants", () => {
  it("rejette les montants négatifs ou non entiers", () => {
    expect(() => assertMinor(-1)).toThrow(MoneyError);
    expect(() => assertMinor(1.5)).toThrow(MoneyError);
    expect(() => assertMinor(Number.NaN)).toThrow(MoneyError);
    expect(assertMinor(0)).toBe(0);
  });

  it("calcule un taux en points de base avec arrondi bas (sans flottant)", () => {
    expect(mulBpsFloor(10_000, 1000)).toBe(1000);
    expect(mulBpsFloor(999, 1000)).toBe(99);
    expect(mulBpsFloor(0, 1000)).toBe(0);
  });

  it("reste exact sur de grands montants", () => {
    expect(mulBpsFloor(1_000_000_000, 3333)).toBe(333_300_000);
  });
});

describe("money — répartition", () => {
  it("répartit sans perdre d'unité", () => {
    expect(allocateMinor(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateMinor(100, [1, 1, 1, 1])).toEqual([25, 25, 25, 25]);
  });

  it("la somme des parts égale toujours le total", () => {
    const shares = allocateMinor(1_000_003, [3, 5, 7, 11]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(1_000_003);
  });

  it("refuse une répartition sans poids", () => {
    expect(() => allocateMinor(10, [0, 0])).toThrow(MoneyError);
    expect(() => allocateMinor(10, [])).toThrow(MoneyError);
  });
});

describe("money — devise et format", () => {
  it("détecte une incohérence de devise", () => {
    expect(assertSameCurrency("xof", "XOF")).toBe("XOF");
    expect(() => assertSameCurrency("XOF", "EUR")).toThrow(MoneyError);
  });

  it("formate XOF sans décimale", () => {
    const out = formatMinor(1_234_567, defaultCurrencyRegistry.get("XOF"));
    expect(out).toContain("FCFA");
    expect(out).not.toContain(".");
  });
});
