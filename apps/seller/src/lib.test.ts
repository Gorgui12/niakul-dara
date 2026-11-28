import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, autoMap, buildRows, parseCsv, parseIntLoose, toCsv } from "./lib/csv.js";
import { delta, duration, greeting, pct, periodRange } from "./lib/fmt.js";
import { NEXT_STEP, FILTER_STATES } from "./lib/orders.js";

describe("CSV", () => {
  it("lit les séparateurs « ; » et « , », les guillemets, le BOM et les fins de ligne Windows", () => {
    expect(parseCsv("﻿a;b;c\r\n1;\"x;y\";3\r\n")).toEqual([["a", "b", "c"], ["1", "x;y", "3"]]);
    expect(parseCsv('a,b\n"he said ""hi""",2')).toEqual([["a", "b"], ['he said "hi"', "2"]]);
    expect(parseCsv("a;b\n\n  ;  \n1;2")).toEqual([["a", "b"], ["1", "2"]]); // lignes vides ignorées
  });
  it("neutralise les formules à l'export (injection CSV) et échappe correctement", () => {
    const out = toCsv([["=HYPERLINK(\"x\")", "+1", "-2", "@a", "ok", 'a"b', "a;b"]]);
    expect(out).toContain("'=HYPERLINK");
    expect(out).toContain("'+1;'-2;'@a;ok;\"a\"\"b\";\"a;b\"");
  });
  it("lit des entiers de FCFA et refuse l'ambigu", () => {
    expect(parseIntLoose("12 500")).toBe(12500);
    expect(parseIntLoose("12 500 FCFA")).toBe(12500);
    for (const bad of ["12,5", "12.5", "abc", "", "1e3"]) expect(parseIntLoose(bad)).toBeNaN();
  });
  it("associe les colonnes par leurs noms usuels et construit des lignes sans NaN", () => {
    const header = ["Titre", "Catégorie", "Prix", "Quantité", "Réf"];
    const map = autoMap(header);
    expect(map).toMatchObject({ title: 0, category: 1, priceMinor: 2, stock: 3, sku: 4, description: -1 });
    const rows = buildRows([["Lit", "Chambre", "12 000", "x", "R1"], ["Table", "Salon", "", "3", ""]], map);
    expect(rows[0]).toMatchObject({ title: "Lit", priceMinor: 12000, stock: null, sku: "R1" });
    expect(rows[1]).toMatchObject({ priceMinor: null, stock: 3 });
    expect(JSON.stringify(rows)).not.toContain("NaN");
    expect(IMPORT_FIELDS.filter((f) => f.required).map((f) => f.key)).toEqual(["title", "category", "priceMinor", "stock"]);
  });
});

describe("formats", () => {
  it("n'invente jamais un pourcentage ou une évolution", () => {
    expect(pct(null)).toBe("—");
    expect(pct(0.5)).toMatch(/50\s%/);
    expect(delta(10, 0)).toEqual({ text: "pas de période comparable", direction: "none" });
    expect(delta(0, 0).direction).toBe("none");
    expect(delta(150, 100)).toEqual({ text: "+50 % vs période précédente", direction: "up" });
    expect(delta(50, 100)).toEqual({ text: "−50 % vs période précédente", direction: "down" });
    expect(delta(100, 100).direction).toBe("flat");
  });
  it("durées lisibles", () => {
    expect(duration(null)).toBe("—");
    expect(duration(30_000)).toBe("moins d'1 min");
    expect(duration(90 * 60_000)).toBe("1 h 30 min");
    expect(duration(72 * 3_600_000)).toBe("3 j");
  });
  it("période et salutation selon l'heure de Dakar (UTC)", () => {
    const r = periodRange(7, 1_000_000_000);
    expect(r.to - r.from).toBe(7 * 86_400_000);
    expect(greeting(new Date("2026-01-01T09:00:00Z"))).toBe("Bonjour");
    expect(greeting(new Date("2026-01-01T20:00:00Z"))).toBe("Bonsoir");
  });
});

describe("états de commande", () => {
  it("chaque état proposé dans le filtre est expliqué au vendeur", () => {
    for (const s of FILTER_STATES) expect(NEXT_STEP[s], s).toBeDefined();
  });
  it("seuls les états PAID/ACCEPTED/PREPARING sont à la charge du vendeur", () => {
    expect(Object.entries(NEXT_STEP).filter(([, v]) => v?.who === "VENDEUR").map(([k]) => k).sort()).toEqual(["ACCEPTED", "PAID", "PREPARING"]);
  });
});
