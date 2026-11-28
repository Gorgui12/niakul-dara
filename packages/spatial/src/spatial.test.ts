import { describe, expect, it } from "vitest";
import {
  type BudgetLine,
  type Placement,
  SpatialError,
  areaMm2,
  checkFit,
  computeBudget,
  floorAreaMm2,
  makeRoom,
  netWallAreaMm2,
  paintLiters,
  rectangularRoom,
  unitsNeeded,
} from "./index.js";

// Salon 5 m × 4 m, plafond 2,8 m.
const salon = rectangularRoom("salon", 5000, 4000, 2800);
const canape = { lengthMm: 2100, widthMm: 900, heightMm: 850 };

const place = (id: string, x: number, y: number, rotation: 0 | 90 = 0, fp = canape): Placement => ({
  id,
  footprint: fp,
  x,
  y,
  rotation,
});

describe("géométrie de la pièce", () => {
  it("calcule l'aire d'un rectangle : 5 m × 4 m = 20 m²", () => {
    expect(floorAreaMm2(salon)).toBe(20_000_000);
  });

  it("calcule l'aire d'une pièce en L", () => {
    const l = makeRoom({
      id: "l",
      polygon: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 2000 },
        { x: 2000, y: 2000 },
        { x: 2000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      heightMm: 2700,
      openings: [],
      reliability: "G3",
    });
    expect(areaMm2(l.polygon)).toBe(12_000_000);
  });

  it("refuse un polygone auto-intersecté, une aire nulle et des coordonnées non entières", () => {
    const bow = [
      { x: 0, y: 0 },
      { x: 1000, y: 1000 },
      { x: 1000, y: 0 },
      { x: 0, y: 1000 },
    ];
    expect(() => makeRoom({ id: "x", polygon: bow, heightMm: 2500, openings: [], reliability: "G3" })).toThrow(/auto-intersecté/);
    const flat = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 2000, y: 0 },
    ];
    expect(() => makeRoom({ id: "x", polygon: flat, heightMm: 2500, openings: [], reliability: "G3" })).toThrow(/Aire nulle/);
    const frac = [
      { x: 0, y: 0 },
      { x: 1000.5, y: 0 },
      { x: 0, y: 1000 },
    ];
    expect(() => makeRoom({ id: "x", polygon: frac, heightMm: 2500, openings: [], reliability: "G3" })).toThrow(/millimètres entiers/);
  });

  it("surface murale nette = périmètre × hauteur − ouvertures", () => {
    const room = makeRoom({
      ...salon,
      openings: [
        { kind: "DOOR", widthMm: 900, heightMm: 2100 },
        { kind: "WINDOW", widthMm: 1200, heightMm: 1200 },
      ],
    });
    // 18 000 mm × 2 800 = 50 400 000 − (1 890 000 + 1 440 000)
    expect(netWallAreaMm2(room)).toBe(47_070_000);
  });

  it("refuse tout métré sur une géométrie non validée (G2)", () => {
    const extrait = rectangularRoom("x", 5000, 4000, 2800, "G2");
    expect(() => floorAreaMm2(extrait)).toThrowError(SpatialError);
    expect(() => netWallAreaMm2(extrait)).toThrow(/Fiabilité G2 insuffisante/);
  });
});

describe("compatibilité dimensionnelle", () => {
  it("un canapé de 2,10 m tient dans un salon de 5 m × 4 m", () => {
    expect(checkFit(salon, place("c", 500, 500)).fits).toBe(true);
  });

  it("un meuble qui dépasse est signalé", () => {
    const r = checkFit(salon, place("c", 3500, 500));
    expect(r.fits).toBe(false);
    expect(r.issues[0]?.code).toBe("OUTSIDE_ROOM");
  });

  it("la rotation change l'emprise : 2,10 m posé en travers ne rentre plus dans 2 m de large", () => {
    const etroit = rectangularRoom("couloir", 2000, 5000, 2800);
    expect(checkFit(etroit, place("c", 0, 0, 0)).fits).toBe(false);
    expect(checkFit(etroit, place("c", 0, 0, 90)).fits).toBe(true);
  });

  it("un meuble plus haut que le plafond est refusé", () => {
    const armoire = { lengthMm: 1000, widthMm: 600, heightMm: 3000 };
    const r = checkFit(salon, place("a", 100, 100, 0, armoire));
    expect(r.issues.map((i) => i.code)).toContain("TOO_TALL");
  });

  it("détecte les collisions entre deux objets mais autorise le contact bord à bord", () => {
    const table = { lengthMm: 1200, widthMm: 800, heightMm: 750 };
    const a = place("a", 0, 0);
    expect(checkFit(salon, place("t", 1000, 100, 0, table), [a]).issues.map((i) => i.code)).toContain("COLLISION");
    expect(checkFit(salon, place("t", 2100, 0, 0, table), [a]).fits).toBe(true);
  });

  it("dans une pièce en L, un objet ne peut pas empiéter sur l'angle rentrant", () => {
    const l = makeRoom({
      id: "l",
      polygon: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 2000 },
        { x: 2000, y: 2000 },
        { x: 2000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      heightMm: 2700,
      openings: [],
      reliability: "G3",
    });
    const bloc = { lengthMm: 1000, widthMm: 1000, heightMm: 500 };
    expect(checkFit(l, place("b", 1500, 1500, 0, bloc)).fits).toBe(false);
    expect(checkFit(l, place("b", 500, 500, 0, bloc)).fits).toBe(true);
  });
});

describe("quantités", () => {
  it("carrelage : 20 m² en carreaux de 60×60 cm avec 10 % de pertes = 62 carreaux", () => {
    expect(unitsNeeded(20_000_000, 600 * 600, 1000)).toBe(62);
  });

  it("peinture : 47,07 m² × 2 couches à 10 m²/L = 10 litres", () => {
    expect(paintLiters(47_070_000, 2, 10)).toBe(10);
  });

  it("refuse les paramètres invalides", () => {
    expect(() => unitsNeeded(0, 100, 0)).toThrow(SpatialError);
    expect(() => unitsNeeded(100, 100, 20_000)).toThrow(SpatialError);
  });
});

describe("budget", () => {
  const base: BudgetLine = {
    variantId: "v1",
    label: "Canapé 3 places",
    quantity: 1,
    unitPriceMinor: 250_000,
    priceAsOf: "2026-10-08",
    provenance: "COUNTED",
    available: true,
  };

  it("sépare produits fermes et matériaux estimés, sans les mélanger", () => {
    const b = computeBudget([
      base,
      { ...base, variantId: "v2", label: "Carrelage 60×60", quantity: 62, unitPriceMinor: 5_000, provenance: "CALCULATED" },
    ]);
    expect(b.selected.totalMinor).toBe(250_000);
    expect(b.estimatedMaterials.totalMinor).toBe(310_000);
    expect(b.disclaimer).toMatch(/pas de devis|ne constitue pas un devis/);
  });

  it("exclut les produits indisponibles du total et les signale", () => {
    const b = computeBudget([base, { ...base, variantId: "v3", label: "Table", available: false }]);
    expect(b.selected.totalMinor).toBe(250_000);
    expect(b.unavailable).toHaveLength(1);
    expect(b.unknowns.join(" ")).toMatch(/indisponible/);
  });

  it("signale toujours main-d'œuvre et livraison comme inconnues ou à confirmer", () => {
    expect(computeBudget([base]).unknowns.join(" ")).toMatch(/Main-d'œuvre/);
    expect(computeBudget([base]).unknowns.join(" ")).toMatch(/livraison/);
    const withEstimated = computeBudget([base], { amountMinor: 5000, status: "ESTIMATED" });
    expect(withEstimated.unknowns.join(" ")).toMatch(/à confirmer/);
    const confirmed = computeBudget([base], { amountMinor: 5000, status: "CONFIRMED" });
    expect(confirmed.unknowns.join(" ")).not.toMatch(/livraison/);
  });

  it("refuse les lignes invalides", () => {
    expect(() => computeBudget([{ ...base, quantity: 0 }])).toThrowError(SpatialError);
    expect(() => computeBudget([{ ...base, unitPriceMinor: -1 }])).toThrowError(SpatialError);
  });
});
