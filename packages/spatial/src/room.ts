/**
 * Pièce et géométrie (Blueprint, Partie 3). Toutes les longueurs sont en millimètres entiers.
 * Niveaux de fiabilité : G3 mesuré/validé · G2 extrait · G1 plausible · G0 illustratif.
 */

export type Reliability = "G0" | "G1" | "G2" | "G3";

const RANK: Record<Reliability, number> = { G0: 0, G1: 1, G2: 2, G3: 3 };

export function atLeast(actual: Reliability, required: Reliability): boolean {
  return RANK[actual] >= RANK[required];
}

export interface Point {
  x: number;
  y: number;
}

export interface Opening {
  kind: "DOOR" | "WINDOW";
  widthMm: number;
  heightMm: number;
}

export interface Room {
  id: string;
  /** Sommets du polygone, dans l'ordre, en mm. */
  polygon: readonly Point[];
  heightMm: number;
  openings: readonly Opening[];
  reliability: Reliability;
}

export class SpatialError extends Error {
  constructor(
    readonly code: "INVALID_ROOM" | "RELIABILITY_TOO_LOW" | "INVALID_INPUT",
    message: string,
  ) {
    super(message);
    this.name = "SpatialError";
  }
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Aire signée (formule du lacet), en mm². */
export function signedArea(polygon: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function areaMm2(polygon: readonly Point[]): number {
  return Math.abs(signedArea(polygon));
}

export function perimeterMm(polygon: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

function segmentsProperlyIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function isSimple(polygon: readonly Point[]): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // Ignore les arêtes adjacentes.
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsProperlyIntersect(polygon[i]!, polygon[(i + 1) % n]!, polygon[j]!, polygon[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

/** Valide et fige une pièce. Lève SpatialError si la géométrie est incohérente. */
export function makeRoom(input: Room): Room {
  if (input.polygon.length < 3) throw new SpatialError("INVALID_ROOM", "Une pièce exige au moins 3 sommets");
  for (const p of input.polygon) {
    if (!Number.isInteger(p.x) || !Number.isInteger(p.y)) {
      throw new SpatialError("INVALID_ROOM", "Les coordonnées doivent être des millimètres entiers");
    }
  }
  // Simplicité d'abord : un polygone en « nœud papillon » peut avoir une aire signée nulle.
  if (!isSimple(input.polygon)) throw new SpatialError("INVALID_ROOM", "Polygone auto-intersecté");
  if (areaMm2(input.polygon) === 0) throw new SpatialError("INVALID_ROOM", "Aire nulle");
  if (!Number.isInteger(input.heightMm) || input.heightMm <= 0) {
    throw new SpatialError("INVALID_ROOM", "Hauteur sous plafond invalide");
  }
  return Object.freeze({ ...input, polygon: Object.freeze([...input.polygon]) });
}

/** Rectangle simple de largeur × profondeur (mm), coin inférieur gauche en (0,0). */
export function rectangularRoom(
  id: string,
  widthMm: number,
  depthMm: number,
  heightMm: number,
  reliability: Reliability = "G3",
): Room {
  return makeRoom({
    id,
    polygon: [
      { x: 0, y: 0 },
      { x: widthMm, y: 0 },
      { x: widthMm, y: depthMm },
      { x: 0, y: depthMm },
    ],
    heightMm,
    openings: [],
    reliability,
  });
}

/** Les quantités (budget) ne sont autorisées que sur une géométrie validée G3. */
export function requireReliability(room: Room, required: Reliability): void {
  if (!atLeast(room.reliability, required)) {
    throw new SpatialError(
      "RELIABILITY_TOO_LOW",
      `Fiabilité ${room.reliability} insuffisante (${required} requis) : validez les dimensions de la pièce`,
    );
  }
}

export function floorAreaMm2(room: Room): number {
  requireReliability(room, "G3");
  return areaMm2(room.polygon);
}

/** Surface murale nette (périmètre × hauteur − ouvertures), en mm². */
export function netWallAreaMm2(room: Room): number {
  requireReliability(room, "G3");
  const gross = perimeterMm(room.polygon) * room.heightMm;
  const openings = room.openings.reduce((sum, o) => sum + o.widthMm * o.heightMm, 0);
  return Math.max(0, Math.round(gross - openings));
}

export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  // Sur le bord = dedans.
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    if (cross(a, b, p) === 0 && Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y)) {
      return true;
    }
  }
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i]!;
    const pj = polygon[j]!;
    if (pi.y > p.y !== pj.y > p.y && p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y) + pi.x) inside = !inside;
  }
  return inside;
}
