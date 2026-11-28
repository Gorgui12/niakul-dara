import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { CartProvider, useCart } from "./cart";

const wrapper = ({ children }: { children: ReactNode }) => <CartProvider>{children}</CartProvider>;

describe("panier local", () => {
  beforeEach(() => localStorage.clear());

  it("ne stocke que des identifiants et des quantités (jamais de prix)", () => {
    const { result } = renderHook(() => useCart(), { wrapper });
    act(() => result.current.add("p1", 2));
    const raw = JSON.parse(localStorage.getItem("nakul.cart.v1")!);
    expect(raw).toEqual([{ productId: "p1", quantity: 2 }]);
  });
  it("cumule, plafonne à 20, supprime à 0", () => {
    const { result } = renderHook(() => useCart(), { wrapper });
    act(() => result.current.add("p1", 15));
    act(() => result.current.add("p1", 15));
    expect(result.current.items[0]!.quantity).toBe(20);
    act(() => result.current.setQuantity("p1", 0));
    expect(result.current.count).toBe(0);
  });
  it("recharge un panier existant et ignore les entrées corrompues", () => {
    localStorage.setItem("nakul.cart.v1", JSON.stringify([{ productId: "p1", quantity: 2 }, { productId: 5, quantity: 1 }, { productId: "p2", quantity: -3 }, { productId: "p3", quantity: 999 }]));
    const { result } = renderHook(() => useCart(), { wrapper });
    expect(result.current.items).toEqual([{ productId: "p1", quantity: 2 }]);
  });
  it("tolère un JSON invalide", () => {
    localStorage.setItem("nakul.cart.v1", "{pas du json");
    const { result } = renderHook(() => useCart(), { wrapper });
    expect(result.current.items).toEqual([]);
  });
  it("ne vide pas le stockage avant de l'avoir lu", () => {
    localStorage.setItem("nakul.cart.v1", JSON.stringify([{ productId: "p1", quantity: 1 }]));
    renderHook(() => useCart(), { wrapper });
    expect(JSON.parse(localStorage.getItem("nakul.cart.v1")!)).toEqual([{ productId: "p1", quantity: 1 }]);
  });
  it("le prix vu à l'ajout est facultatif, conservé tel quel et modifiable (avertissement seulement)", () => {
    const { result } = renderHook(() => useCart(), { wrapper });
    act(() => result.current.add("p1", 1, 285000));
    expect(result.current.items[0]).toEqual({ productId: "p1", quantity: 1, seenMinor: 285000 });
    act(() => result.current.acknowledgePrice("p1", 290000));
    expect(result.current.items[0]!.seenMinor).toBe(290000);
  });
  it("rejette un prix vu invalide au rechargement", () => {
    localStorage.setItem("nakul.cart.v1", JSON.stringify([{ productId: "p1", quantity: 1, seenMinor: -5 }, { productId: "p2", quantity: 1, seenMinor: "x" }]));
    const { result } = renderHook(() => useCart(), { wrapper });
    expect(result.current.items).toEqual([{ productId: "p1", quantity: 1 }, { productId: "p2", quantity: 1 }]);
  });
});
