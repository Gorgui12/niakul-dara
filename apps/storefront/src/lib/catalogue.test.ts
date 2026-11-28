import { describe, expect, it } from "vitest";
import { hrefWith, isFiltered, parseParams, toApiQuery } from "./catalogue";
import { progress, HAPPY_PATH } from "./orders";
import { phoneOk } from "@/app/(prive)/(compte)/commande/phone";

describe("parseParams : lecture défensive de l'URL", () => {
  it("ignore tri inconnu, prix négatifs ou non numériques, vendeur invalide", () => {
    const p = parseParams({ sort: "hack", minPrice: "-5", maxPrice: "abc", store: "../etc", page: "-3" });
    expect(p).toEqual({ q: "", page: 1, inStock: false, attrs: {} });
  });
  it("lit marque et filtres d'attributs, et n'accepte que des clés sûres", () => {
    const p = parseParams({ brand: "Sahel Mobile", "attr.storage": "128 Go", "attr.Bad-Key": "x", "attr.ram": "x".repeat(200) });
    expect(p.brand).toBe("Sahel Mobile");
    expect(p.attrs).toEqual({ storage: "128 Go" });
    expect(isFiltered(p)).toBe(true);
    expect(toApiQuery(p)).toMatchObject({ brand: "Sahel Mobile", attrs: { storage: "128 Go" } });
    expect(hrefWith("/categories/smartphones", p, {})).toBe("/categories/smartphones?brand=Sahel+Mobile&attr.storage=128+Go");
  });
  it("accepte des valeurs valides et plafonne la page et la requête", () => {
    const p = parseParams({ q: "x".repeat(300), sort: "price_asc", minPrice: "10 000", maxPrice: "50000", store: "maison-teranga-demo", inStock: "1", page: "99999" });
    expect(p.q).toHaveLength(100);
    expect(p).toMatchObject({ sort: "price_asc", minPrice: 10000, maxPrice: 50000, store: "maison-teranga-demo", inStock: true, page: 500 });
  });
  it("prend la première valeur d'un paramètre répété", () => {
    expect(parseParams({ sort: ["new", "price_asc"] }).sort).toBe("new");
  });
});

describe("indexation et URL", () => {
  it("une variante filtrée ou triée est détectée (donc noindex)", () => {
    expect(isFiltered(parseParams({}))).toBe(false);
    expect(isFiltered(parseParams({ page: "2" }))).toBe(false);
    for (const q of [{ sort: "new" }, { minPrice: "1" }, { maxPrice: "1" }, { store: "a" }, { inStock: "1" }]) expect(isFiltered(parseParams(q))).toBe(true);
  });
  it("hrefWith conserve les filtres et retire ceux qu'on supprime", () => {
    const p = parseParams({ q: "lit", sort: "new", maxPrice: "100", page: "3" });
    expect(hrefWith("/recherche", p, { page: 1, sort: undefined })).toBe("/recherche?q=lit&maxPrice=100");
    expect(hrefWith("/categories/salon", parseParams({}), {})).toBe("/categories/salon");
    expect(hrefWith("/x", p, { page: 4 })).toBe("/x?q=lit&sort=new&maxPrice=100&page=4");
  });
  it("toApiQuery ne transmet que des paramètres validés, avec décalage de page", () => {
    expect(toApiQuery(parseParams({ q: "lit", inStock: "1", page: "2" }))).toEqual({ search: "lit", inStock: true, limit: 12, offset: 12 });
  });
});

describe("suivi de commande", () => {
  it("la progression suit le parcours nominal et n'existe pas pour les états hors parcours", () => {
    expect(progress("PAID")).toEqual({ step: 1, total: HAPPY_PATH.length });
    expect(progress("DELIVERED")).toEqual({ step: HAPPY_PATH.length, total: HAPPY_PATH.length });
    expect(progress("COMPLETED")?.step).toBe(HAPPY_PATH.length);
    expect(progress("REJECTED")).toBeNull();
    expect(progress("CANCELLED")).toBeNull();
    expect(progress("CREATED")).toBeNull();
  });
});

describe("téléphone : validation souple", () => {
  it("accepte les formats courants", () => {
    for (const n of ["77 123 45 67", "771234567", "+221 77 123 45 67", "00221771234567", "(33) 1 23 45 67 89", "77.123.45.67"]) expect(phoneOk(n), n).toBe(true);
  });
  it("refuse le trop court, les lettres et le vide", () => {
    for (const n of ["12", "abc", "", "7712345", "77 123 45 6x"]) expect(phoneOk(n), n).toBe(false);
  });
});
