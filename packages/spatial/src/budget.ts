import { SpatialError } from "./room.js";

/**
 * Budget et liste d'achat (Blueprint, Partie 3 §6). Les blocs ne sont JAMAIS additionnés sans étiquette :
 * un budget indicatif n'est pas un devis professionnel.
 */

export type QuantityProvenance = "COUNTED" | "CALCULATED" | "ESTIMATED";

export interface BudgetLine {
  variantId: string;
  label: string;
  quantity: number;
  /** Prix catalogue en unité mineure, horodaté. */
  unitPriceMinor: number;
  priceAsOf: string;
  provenance: QuantityProvenance;
  roomId?: string;
  available: boolean;
}

export interface DeliveryCost {
  amountMinor: number;
  status: "CONFIRMED" | "ESTIMATED";
}

export interface BudgetSummary {
  /** Produits sélectionnés, quantités comptées (prix et quantités fermes). */
  selected: { lines: readonly BudgetLine[]; totalMinor: number };
  /** Matériaux dont la quantité est calculée ou estimée (avec pertes et hypothèses). */
  estimatedMaterials: { lines: readonly BudgetLine[]; totalMinor: number };
  delivery: DeliveryCost | null;
  /** Éléments exclus ou inconnus, listés explicitement. */
  unknowns: readonly string[];
  unavailable: readonly BudgetLine[];
  disclaimer: string;
}

export const BUDGET_DISCLAIMER = "Estimation indicative — ne constitue pas un devis professionnel.";

function lineTotal(line: BudgetLine): number {
  if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
    throw new SpatialError("INVALID_INPUT", `Quantité invalide pour ${line.label}`);
  }
  if (!Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) {
    throw new SpatialError("INVALID_INPUT", `Prix invalide pour ${line.label}`);
  }
  return line.quantity * line.unitPriceMinor;
}

export function computeBudget(lines: readonly BudgetLine[], delivery: DeliveryCost | null = null): BudgetSummary {
  const selected: BudgetLine[] = [];
  const estimated: BudgetLine[] = [];
  const unavailable: BudgetLine[] = [];
  for (const line of lines) {
    lineTotal(line); // valide
    if (!line.available) {
      unavailable.push(line);
      continue;
    }
    (line.provenance === "COUNTED" ? selected : estimated).push(line);
  }
  const unknowns = ["Main-d'œuvre et installation (non estimées)"];
  if (!delivery) unknowns.push("Frais de livraison (non calculés)");
  else if (delivery.status === "ESTIMATED") unknowns.push("Frais de livraison estimés, à confirmer");
  if (unavailable.length > 0) unknowns.push(`${unavailable.length} produit(s) indisponible(s), exclus du total`);
  return {
    selected: { lines: selected, totalMinor: selected.reduce((s, l) => s + lineTotal(l), 0) },
    estimatedMaterials: { lines: estimated, totalMinor: estimated.reduce((s, l) => s + lineTotal(l), 0) },
    delivery,
    unknowns,
    unavailable,
    disclaimer: BUDGET_DISCLAIMER,
  };
}

/** Nombre d'unités (carreaux, etc.) pour couvrir une surface, pertes comprises, arrondi au supérieur. */
export function unitsNeeded(areaMm2: number, unitAreaMm2: number, lossBps: number): number {
  if (!(areaMm2 > 0) || !(unitAreaMm2 > 0)) throw new SpatialError("INVALID_INPUT", "Surfaces invalides");
  if (!Number.isInteger(lossBps) || lossBps < 0 || lossBps > 10_000) {
    throw new SpatialError("INVALID_INPUT", "Taux de perte invalide (0–10000 bps)");
  }
  return Math.ceil((areaMm2 * (10_000 + lossBps)) / (unitAreaMm2 * 10_000));
}

/** Litres de peinture : surface × couches ÷ rendement (m²/L), arrondi au supérieur au litre. */
export function paintLiters(wallAreaMm2: number, coats: number, yieldM2PerLiter: number): number {
  if (!(wallAreaMm2 > 0) || !Number.isInteger(coats) || coats <= 0 || !(yieldM2PerLiter > 0)) {
    throw new SpatialError("INVALID_INPUT", "Paramètres de peinture invalides");
  }
  return Math.ceil((wallAreaMm2 / 1_000_000) * coats / yieldM2PerLiter);
}
