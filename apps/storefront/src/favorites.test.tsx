import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { FavoritesProvider, useFavorites } from "./favorites";

const wrapper = ({ children }: { children: ReactNode }) => <FavoritesProvider>{children}</FavoritesProvider>;

describe("favoris sur l'appareil", () => {
  beforeEach(() => localStorage.clear());
  it("ajoute, retire et mémorise des identifiants uniquement", () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });
    act(() => { result.current.toggle("p1"); });
    expect(result.current.has("p1")).toBe(true);
    expect(JSON.parse(localStorage.getItem("nakul.favorites.v1")!)).toEqual(["p1"]);
    act(() => { result.current.toggle("p1"); });
    expect(result.current.ids).toEqual([]);
  });
  it("recharge et ignore les valeurs corrompues", () => {
    localStorage.setItem("nakul.favorites.v1", JSON.stringify(["a", 3, null, "b"]));
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.ids).toEqual(["a", "b"]);
  });
  it("tolère un JSON invalide", () => {
    localStorage.setItem("nakul.favorites.v1", "{x");
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.ids).toEqual([]);
  });
});
