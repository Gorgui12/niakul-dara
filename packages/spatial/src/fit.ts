import { type Point, type Room, pointInPolygon } from "./room.js";

/**
 * Compatibilité dimensionnelle déterministe (Blueprint, Partie 3 §5.3) — pas d'IA.
 * Limite connue du MVP : rotations de 0° ou 90° uniquement (emprise rectangulaire alignée sur les axes).
 */

export interface Footprint {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

export interface Placement {
  id: string;
  footprint: Footprint;
  /** Coin inférieur gauche de l'emprise après rotation, en mm. */
  x: number;
  y: number;
  rotation: 0 | 90;
}

export type FitIssue = "OUTSIDE_ROOM" | "TOO_TALL" | "COLLISION" | "WALL_CORNER_INSIDE";

export interface FitResult {
  fits: boolean;
  issues: readonly { code: FitIssue; detail?: string }[];
}

function extents(p: Placement): { w: number; d: number } {
  return p.rotation === 0
    ? { w: p.footprint.lengthMm, d: p.footprint.widthMm }
    : { w: p.footprint.widthMm, d: p.footprint.lengthMm };
}

export function corners(p: Placement): Point[] {
  const { w, d } = extents(p);
  return [
    { x: p.x, y: p.y },
    { x: p.x + w, y: p.y },
    { x: p.x + w, y: p.y + d },
    { x: p.x, y: p.y + d },
  ];
}

function overlapStrictly(a: Placement, b: Placement): boolean {
  const ea = extents(a);
  const eb = extents(b);
  return a.x < b.x + eb.w && b.x < a.x + ea.w && a.y < b.y + eb.d && b.y < a.y + ea.d;
}

/** Vérifie qu'un objet tient dans la pièce sans heurter les autres placements. */
export function checkFit(room: Room, candidate: Placement, others: readonly Placement[] = []): FitResult {
  const issues: { code: FitIssue; detail?: string }[] = [];
  const box = corners(candidate);

  if (!box.every((c) => pointInPolygon(c, room.polygon))) {
    issues.push({ code: "OUTSIDE_ROOM" });
  } else {
    // Pièce concave : un sommet de la pièce ne doit pas se trouver strictement dans l'emprise.
    const { w, d } = extents(candidate);
    const intruding = room.polygon.some(
      (v) => v.x > candidate.x && v.x < candidate.x + w && v.y > candidate.y && v.y < candidate.y + d,
    );
    if (intruding) issues.push({ code: "WALL_CORNER_INSIDE" });
  }

  if (candidate.footprint.heightMm > room.heightMm) {
    issues.push({
      code: "TOO_TALL",
      detail: `${candidate.footprint.heightMm} mm > hauteur sous plafond ${room.heightMm} mm`,
    });
  }

  for (const other of others) {
    if (other.id !== candidate.id && overlapStrictly(candidate, other)) {
      issues.push({ code: "COLLISION", detail: other.id });
    }
  }

  return { fits: issues.length === 0, issues };
}
