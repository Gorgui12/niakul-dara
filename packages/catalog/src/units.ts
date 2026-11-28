/**
 * Unités de longueur. En interne, toute longueur est stockée en MILLIMÈTRES (entier) :
 * pas de flottants, pas d'ambiguïté d'unité. Les conversions sont explicites et centralisées.
 */
export type LengthUnit = "mm" | "cm" | "m";

const TO_MM: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000 };

export type Millimeters = number & { readonly __brand: "mm" };

export function toMillimeters(value: number, unit: LengthUnit): Millimeters {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Longueur invalide : ${value} ${unit}`);
  const mm = Math.round(value * TO_MM[unit]);
  if (mm <= 0) throw new RangeError(`Longueur trop petite : ${value} ${unit}`);
  return mm as Millimeters;
}

export function fromMillimeters(mm: Millimeters, unit: LengthUnit): number {
  return mm / TO_MM[unit];
}
