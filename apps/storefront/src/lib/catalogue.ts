import { PAGE_SIZE } from "./site";

export const SORTS = { new: "Mis à jour récemment", price_asc: "Prix croissant", price_desc: "Prix décroissant" } as const;
export type SortKey = keyof typeof SORTS;

export interface CatalogueParams {
  q: string; page: number; sort?: SortKey; minPrice?: number; maxPrice?: number; store?: string; inStock: boolean; brand?: string;
  /** Filtres d'attributs de la catégorie (clé → valeur), lus depuis `attr.<clé>` ; le serveur ignore ceux qui ne s'appliquent pas. */
  attrs: Record<string, string>;
}
type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const money = (v: string | undefined) => {
  if (!v) return undefined;
  const n = Math.floor(Number(v.replace(/\s/g, "")));
  return Number.isFinite(n) && n >= 0 && n < 1e10 ? n : undefined;
};

/** Lecture défensive des paramètres d'URL : toute valeur inconnue ou invalide est ignorée (jamais transmise telle quelle à l'API). */
export function parseParams(raw: Raw): CatalogueParams {
  const sort = one(raw["sort"]);
  const p: CatalogueParams = {
    q: (one(raw["q"]) ?? "").trim().slice(0, 100),
    page: Math.min(500, Math.max(1, Math.floor(Number(one(raw["page"]))) || 1)),
    inStock: one(raw["inStock"]) === "1",
    attrs: {},
  };
  if (sort && sort in SORTS) p.sort = sort as SortKey;
  const min = money(one(raw["minPrice"])), max = money(one(raw["maxPrice"]));
  if (min !== undefined) p.minPrice = min;
  if (max !== undefined) p.maxPrice = max;
  const store = one(raw["store"]);
  if (store && /^[a-z0-9-]{1,80}$/.test(store)) p.store = store;
  const brand = one(raw["brand"])?.trim();
  if (brand && brand.length <= 60) p.brand = brand;
  for (const [k, v] of Object.entries(raw)) {
    const val = one(v)?.trim();
    if (/^attr\.[a-z_]{1,40}$/.test(k) && val && val.length <= 80 && Object.keys(p.attrs).length < 8) p.attrs[k.slice(5)] = val;
  }
  return p;
}

/** Vrai si l'URL est une VARIANTE filtrée/triée : elle n'est jamais indexée (canonique vers la page de base). */
export const isFiltered = (p: CatalogueParams) => Boolean(p.sort || p.minPrice !== undefined || p.maxPrice !== undefined || p.store || p.inStock || p.brand || Object.keys(p.attrs).length > 0);

export function toApiQuery(p: CatalogueParams) {
  return {
    ...(p.q ? { search: p.q } : {}), ...(p.sort ? { sort: p.sort } : {}),
    ...(p.minPrice !== undefined ? { minPrice: p.minPrice } : {}), ...(p.maxPrice !== undefined ? { maxPrice: p.maxPrice } : {}),
    ...(p.store ? { store: p.store } : {}), ...(p.inStock ? { inStock: true } : {}),
    ...(p.brand ? { brand: p.brand } : {}), ...(Object.keys(p.attrs).length ? { attrs: p.attrs } : {}),
    limit: PAGE_SIZE, offset: (p.page - 1) * PAGE_SIZE,
  };
}

/** Construit une URL en conservant les paramètres courants, avec surcharges ; `undefined` supprime un paramètre. */
export function hrefWith(base: string, p: CatalogueParams, over: Partial<Record<keyof CatalogueParams, unknown>> = {}) {
  const m = { ...p, ...over } as Record<string, unknown>;
  const u = new URLSearchParams();
  if (m["q"]) u.set("q", String(m["q"]));
  if (m["sort"]) u.set("sort", String(m["sort"]));
  if (m["minPrice"] !== undefined && m["minPrice"] !== "") u.set("minPrice", String(m["minPrice"]));
  if (m["maxPrice"] !== undefined && m["maxPrice"] !== "") u.set("maxPrice", String(m["maxPrice"]));
  if (m["store"]) u.set("store", String(m["store"]));
  if (m["inStock"]) u.set("inStock", "1");
  if (m["brand"]) u.set("brand", String(m["brand"]));
  for (const [k, v] of Object.entries((m["attrs"] ?? {}) as Record<string, string>)) if (v) u.set(`attr.${k}`, v);
  if (Number(m["page"]) > 1) u.set("page", String(m["page"]));
  const s = u.toString();
  return s ? `${base}?${s}` : base;
}
