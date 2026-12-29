import type { Product, PublicStore } from "@nakul/api-client";

export type PaletteKey = "ocean" | "teranga" | "bougain" | "baobab" | "lagoon" | "corail";

export interface MarketPalette {
  key: PaletteKey;
  /** Couleurs pour les illustrations SVG. */
  hex: string;
  deepHex: string;
  softHex: string;
  accentHex: string;
  secondHex: string;
  /** Paires texte / fond garanties AA (vérifiées par test unitaire). */
  solidBgHex: string;
  solidFgHex: string;
  softBgHex: string;
  softFgHex: string;
  chipClass: string;
  softChipClass: string;
  panelClass: string;
  textClass: string;
  dotClass: string;
}

export const PALETTES: Record<PaletteKey, MarketPalette> = {
  ocean: {
    key: "ocean",
    hex: "#1d52c9", deepHex: "#0d1b3e", softHex: "#dbe7ff", accentHex: "#f2b01e", secondHex: "#38bdf8",
    solidBgHex: "#16419f", solidFgHex: "#ffffff", softBgHex: "#dbe7ff", softFgHex: "#0d1b3e",
    chipClass: "bg-ocean-700 text-white", softChipClass: "bg-ocean-100 text-ocean-900",
    panelClass: "bg-ocean-50 border-ocean-200", textClass: "text-ocean-700", dotClass: "bg-ocean-500",
  },
  teranga: {
    key: "teranga",
    hex: "#f2b01e", deepHex: "#78350f", softHex: "#fef3c7", accentHex: "#be185d", secondHex: "#166534",
    solidBgHex: "#f2b01e", solidFgHex: "#0d1b3e", softBgHex: "#fef3c7", softFgHex: "#78350f",
    chipClass: "bg-teranga text-ink", softChipClass: "bg-teranga-light text-teranga-deep",
    panelClass: "bg-bazin border-[#f3e5c3]", textClass: "text-teranga-deep", dotClass: "bg-teranga",
  },
  bougain: {
    key: "bougain",
    hex: "#be185d", deepHex: "#831843", softHex: "#fce7f3", accentHex: "#f2b01e", secondHex: "#f472b6",
    solidBgHex: "#be185d", solidFgHex: "#ffffff", softBgHex: "#fce7f3", softFgHex: "#831843",
    chipClass: "bg-bougain text-white", softChipClass: "bg-bougain-light text-bougain-deep",
    panelClass: "bg-[#fdf2f8] border-[#fbcfe8]", textClass: "text-bougain", dotClass: "bg-bougain",
  },
  baobab: {
    key: "baobab",
    hex: "#166534", deepHex: "#14532d", softHex: "#dcfce7", accentHex: "#f2b01e", secondHex: "#22c55e",
    solidBgHex: "#166534", solidFgHex: "#ffffff", softBgHex: "#dcfce7", softFgHex: "#14532d",
    chipClass: "bg-baobab text-white", softChipClass: "bg-baobab-light text-baobab-deep",
    panelClass: "bg-[#f0fdf4] border-[#bbf7d0]", textClass: "text-baobab", dotClass: "bg-baobab",
  },
  lagoon: {
    key: "lagoon",
    hex: "#0891b2", deepHex: "#164e63", softHex: "#cffafe", accentHex: "#f2b01e", secondHex: "#155e75",
    solidBgHex: "#155e75", solidFgHex: "#ffffff", softBgHex: "#cffafe", softFgHex: "#164e63",
    chipClass: "bg-lagoon text-white", softChipClass: "bg-lagoon-light text-lagoon-deep",
    panelClass: "bg-[#ecfeff] border-[#a5f3fc]", textClass: "text-lagoon", dotClass: "bg-lagoon",
  },
  corail: {
    key: "corail",
    hex: "#ea580c", deepHex: "#7c2d12", softHex: "#ffedd5", accentHex: "#be185d", secondHex: "#f2b01e",
    solidBgHex: "#c2410c", solidFgHex: "#ffffff", softBgHex: "#ffedd5", softFgHex: "#7c2d12",
    chipClass: "bg-corail text-white", softChipClass: "bg-corail-light text-corail-deep",
    panelClass: "bg-[#fff7ed] border-[#fed7aa]", textClass: "text-corail", dotClass: "bg-corail",
  },
};

const ICON_PALETTE: Record<string, PaletteKey> = {
  device: "ocean",
  laptop: "lagoon",
  shirt: "bougain",
  bag: "teranga",
  sparkle: "corail",
  home: "teranga",
  plug: "lagoon",
  ball: "baobab",
  gamepad: "ocean",
  book: "teranga",
  baby: "lagoon",
  basket: "baobab",
  box: "ocean",
};

const KEYS = Object.keys(PALETTES) as PaletteKey[];

export function paletteKeyByHash(seed: string): PaletteKey {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return KEYS[h % KEYS.length]!;
}

export function paletteFor(icon?: string | undefined, seed = ""): MarketPalette {
  const mapped = icon ? ICON_PALETTE[icon] : undefined;
  return PALETTES[mapped ?? (seed ? paletteKeyByHash(seed) : "ocean")];
}

export function paletteFromKey(key: PaletteKey): MarketPalette {
  return PALETTES[key];
}

/** Monogramme d'affichage à partir du nom de boutique (lettres uniquement, jamais inventé). */
export function monogram(name: string): string {
  const words = name.replace(/\(démo\)/gi, "").trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const letters = words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return letters || name.slice(0, 2).toUpperCase() || "ND";
}

/** Résumé factuel du catalogue (marques, villes, prix minimum) — aucune valeur inventée. */
export function summarizeCatalog(products: readonly Product[], stores: readonly Pick<PublicStore, "city">[] = []) {
  const brands: string[] = [];
  const cities: string[] = [];
  let minPrice: number | null = null;
  const pushUnique = (arr: string[], v: string, max: number) => {
    const s = v.trim();
    if (s && !arr.includes(s) && arr.length < max) arr.push(s);
  };
  for (const p of products) {
    pushUnique(brands, p.brand ?? "", 8);
    pushUnique(cities, p.store.city, 6);
    if (minPrice === null || p.priceMinor < minPrice) minPrice = p.priceMinor;
  }
  for (const s of stores) pushUnique(cities, s.city, 6);
  return { brands, cities, minPrice };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((x) => x + x).join("") : clean;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(fg: string, bg: string): number {
  const a = relativeLuminance(fg), b = relativeLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
