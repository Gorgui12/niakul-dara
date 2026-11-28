import { type LengthUnit, type Millimeters, toMillimeters } from "./units.js";

/** Catégories et leur exigence spatiale (Blueprint, Partie 3 §5.1). */
export type SpatialKind = "FURNITURE" | "OPENING" | "COVERING" | "BULK_MATERIAL" | "EQUIPMENT" | "NONE";

export type ModelStatus = "OFFICIAL" | "GENERIC" | "NONE";

export interface DimensionsInput {
  length: number;
  width: number;
  height: number;
  unit: LengthUnit;
  /** Poids en grammes (entier), optionnel selon la catégorie. */
  weightGrams?: number;
}

export interface Dimensions {
  lengthMm: Millimeters;
  widthMm: Millimeters;
  heightMm: Millimeters;
  weightGrams?: number;
}

export function makeDimensions(input: DimensionsInput): Dimensions {
  const dims: Dimensions = {
    lengthMm: toMillimeters(input.length, input.unit),
    widthMm: toMillimeters(input.width, input.unit),
    heightMm: toMillimeters(input.height, input.unit),
  };
  if (input.weightGrams !== undefined) {
    if (!Number.isInteger(input.weightGrams) || input.weightGrams <= 0) {
      throw new RangeError("Poids invalide (entier de grammes > 0 requis)");
    }
    dims.weightGrams = input.weightGrams;
  }
  return dims;
}

export type Anchor = "FLOOR" | "WALL" | "CEILING";

export interface ProductVariant {
  id: string;
  sku: string;
  /** Prix en unité mineure de la devise (XOF : entier de FCFA). */
  priceMinor: number;
  currency: string;
  dimensions?: Dimensions;
  anchor?: Anchor;
  /** Statut du visuel 3D. Les dimensions font foi, jamais le modèle. */
  modelStatus: ModelStatus;
}

export interface Product {
  id: string;
  storeId: string;
  title: string;
  categoryId: string;
  spatialKind: SpatialKind;
  variants: readonly ProductVariant[];
}

export type PlaceabilityReason =
  | "OK"
  | "NOT_SPATIAL_CATEGORY"
  | "MISSING_DIMENSIONS"
  | "MISSING_ANCHOR"
  | "NOT_PLACEABLE_KIND";

export interface Placeability {
  placeable: boolean;
  reason: PlaceabilityReason;
}

/**
 * Un produit n'est « plaçable » dans une scène que si ses dimensions sont connues (règle déterministe).
 * Un produit sans dimensions est non plaçable ; le vendeur est invité à les compléter.
 */
export function placeability(product: Product, variant: ProductVariant): Placeability {
  switch (product.spatialKind) {
    case "NONE":
      return { placeable: false, reason: "NOT_SPATIAL_CATEGORY" };
    case "BULK_MATERIAL":
    case "COVERING":
      // Quantifiables dans le budget, mais pas posés comme objets 3D.
      return { placeable: false, reason: "NOT_PLACEABLE_KIND" };
    case "FURNITURE":
    case "EQUIPMENT":
    case "OPENING":
      if (!variant.dimensions) return { placeable: false, reason: "MISSING_DIMENSIONS" };
      if (!variant.anchor) return { placeable: false, reason: "MISSING_ANCHOR" };
      return { placeable: true, reason: "OK" };
  }
}

/** Part des variantes plaçables d'un lot de produits : indicateur de qualité du catalogue pilote. */
export function placeableRatio(products: readonly Product[]): number {
  let total = 0;
  let ok = 0;
  for (const product of products) {
    if (product.spatialKind === "NONE") continue;
    for (const variant of product.variants) {
      total += 1;
      if (placeability(product, variant).placeable) ok += 1;
    }
  }
  return total === 0 ? 0 : ok / total;
}
