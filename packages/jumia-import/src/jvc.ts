/**
 * Adaptateur Jumia Vendor Center (JVC) -> format d'import NAKUL DARA.
 *
 * Le fichier JVC (export CSV ou mod��le Excel) dǸcrit des fiches produit : nom, description, rǸfǸrence (SellerSKU),
 * marque, catǸgorie (ex. �� 1003803 - Ordinateurs portables ��), caractǸristiques (couleur, stockage, mǸmoire�?�) et
 * images. Ce module :
 *  1. dǸtecte les colonnes connues du fichier JVC (tolǸrant aux intitulǸs FR/EN) ;
 *  2. associe la catǸgorie JVC �� une catǸgorie de la plateforme (mots-clǸs + recouvrement de tokens) ;
 *  3. convertit les caractǸristiques valides pour la catǸgorie cible ;
 *  4. produit les lignes prǸtes pour l'API d'import.
 */
import { parseMoney, parseIntLoose } from "./csv.js";

export type AttributeValue = string | number | boolean;

export interface AttrDefLike {
  key: string;
  type: "text" | "number" | "enum" | "boolean";
  options?: readonly string[];
  unit?: string;
}

export interface TaxonomyNodeLike {
  id: string;
  name: string;
  parentId?: string | null;
  /** Chemin racine -> feuille (noms). */
  path: string[];
  aliases?: readonly string[];
  attributes?: readonly AttrDefLike[];
}

export type JvcField =
  | "title"
  | "description"
  | "sku"
  | "brand"
  | "category"
  | "price"
  | "stock"
  | "color"
  | "storage"
  | "ram"
  | "screen"
  | "condition"
  | "barcode"
  | "mainImage";

export type JvcCols = Record<JvcField, number>;

const FIELDS: Array<{ key: JvcField; aliases: string[] }> = [
  { key: "title", aliases: ["name_fr", "name", "nom_fr", "nom", "titre", "product_name", "libelle_fr", "libelle", "designation"] },
  { key: "description", aliases: ["description_fr", "description", "desc", "long_description"] },
  { key: "sku", aliases: ["sellersku", "seller_sku", "sku", "reference", "ref", "reference_vendeur", "seller_sku_id"] },
  { key: "brand", aliases: ["brand", "marque", "marque_produit"] },
  { key: "category", aliases: ["primarycategory", "primary_category", "categorie_principale", "categorie_primaire", "category", "categorie"] },
  { key: "price", aliases: ["price", "prix", "price_fcfa", "prix_fcfa", "selling_price", "sale_price", "prix_de_vente"] },
  { key: "stock", aliases: ["quantity", "quantite", "qty", "stock", "quantite_disponible", "available_quantity", "stock_disponible"] },
  { key: "color", aliases: ["color_fr", "color", "couleur_fr", "couleur"] },
  { key: "storage", aliases: ["storage_capacity", "stockage", "capacity", "capacite", "capacite_de_stockage", "memoire_de_stockage"] },
  { key: "ram", aliases: ["system_memory", "memoire_vive", "ram", "memoire_ram"] },
  { key: "screen", aliases: ["display_size", "screen_size", "taille_ecran", "taille_de_l_ecran", "ecran"] },
  { key: "condition", aliases: ["variation", "condition", "etat"] },
  { key: "barcode", aliases: ["gtin_barcode", "barcode", "ean", "gtin", "code_barre"] },
  { key: "mainImage", aliases: ["mainimage", "image1", "image", "image_principale", "photo"] },
];

const normKey = (s: string): string => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

/** DǸtecte les colonnes JVC dans un en-tǸte. Les intitulǸs FR sont prioritaires (�� Name_FR �� > �� Name ��). */
export function detectColumns(header: string[]): JvcCols {
  const keys = header.map(normKey);
  const cols = Object.fromEntries(FIELDS.map((f) => [f.key, -1])) as JvcCols;
  for (const field of FIELDS) {
    for (const alias of field.aliases) {
      const idx = keys.indexOf(normKey(alias));
      if (idx >= 0) { cols[field.key] = idx; break; }
    }
  }
  return cols;
}

/** Un en-tǸte qui ressemble �� un fichier JVC : un titre ET au moins une rǸfǸrence/catǸgorie/marque. */
export function looksLikeJvc(cols: JvcCols): boolean {
  return cols.title >= 0 && (cols.sku >= 0 || cols.category >= 0 || cols.brand >= 0);
}

/** Retire le code numǸrique JVC en dǸbut de valeur (�� 1054091 - Hp �� -> �� Hp ��). */
export function stripLeadingCode(raw: string): string {
  const m = /^\s*\d{3,}\s*-\s*(.+)$/.exec(raw ?? "");
  return (m ? m[1]! : raw ?? "").trim();
}

export interface JvcCategory {
  /** Code Jumia (�� 1003803 ��) si prǸsent. */
  code: string;
  /** Dernier segment du chemin (nom court). */
  label: string;
  /** Segments du chemin hiǸrarchique JVC. */
  segments: string[];
  full: string;
}

export function parseJvcCategory(raw: string): JvcCategory {
  const full = (raw ?? "").trim();
  const m = /^(\d{3,})\s*-\s*(.*)$/.exec(full);
  const code = m ? m[1]! : "";
  const rest = (m ? m[2]! : full).trim();
  const segments = rest.split("/").map((s) => s.trim()).filter(Boolean);
  const label = segments.length > 0 ? segments[segments.length - 1]! : rest;
  return { code, label, segments, full };
}

export interface CategoryMatch {
  id: string;
  name: string;
  path: string[];
  score: number;
  reason: "keyword" | "alias" | "name" | "path";
}

const STOP = new Set(["de", "la", "le", "les", "du", "des", "un", "une", "pour", "avec", "et", "en", "a", "au", "aux", "the", "and", "for", "with", "of"]);

export function norm(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const tokens = (s: string): Set<string> => {
  const out = new Set<string>();
  for (const raw of norm(s).split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.add(raw.length > 4 && raw.endsWith("s") ? raw.slice(0, -1) : raw);
  }
  return out;
};

const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
};

/** Mots-clǸs mǸtier : un terme prǸsent dans la feuille JVC cible directement une catǸgorie plateforme. */
const KEYWORDS: Array<{ id: string; words: string[] }> = [
  { id: "informatique", words: ["ordinateur", "laptop", "notebook", "netbook", "ultrabook", "macbook", "pc", "imprimante", "clavier", "souris", "moniteur", "disque dur", "ssd", "ecran pc"] },
  { id: "smartphones", words: ["smartphone", "telephone", "iphone", "galaxy", "android", "portable"] },
  { id: "audio", words: ["ecouteur", "casque", "earphone", "headset", "headphone", "enceinte", "speaker", "airpod", "haut parleur"] },
  { id: "accessoires-telephone", words: ["chargeur", "cable", "coque", "etui", "batterie", "powerbank", "batterie externe", "support telephone", "carte sim"] },
  { id: "electromenager", words: ["refrigerateur", "frigo", "congelateur", "machine a laver", "lave linge", "climatiseur", "climatisation", "clim", "ventilateur", "micro onde", "microonde", "blender", "mixeur", "cuisiniere", "bouilloire", "aspirateur", "fer a repasser", "chauffe eau", "bouilloire"] },
  { id: "salon", words: ["salon", "canape", "table basse", "meuble tv"] },
  { id: "chambre", words: ["chambre", "lit", "matelas", "armoire", "commode"] },
  { id: "cuisine", words: ["cuisine", "vaisselle", "casserole", "assiette", "couteau", "verre"] },
  { id: "rangement", words: ["rangement", "etagere", "boite", "panier", "placard", "buffet"] },
  { id: "bureau", words: ["bureau", "classeur", "chaise de bureau"] },
  { id: "decoration", words: ["decoration", "deco", "tapis", "cadre", "lampe", "coussin", "rideau", "miroir", "vase"] },
  { id: "maison-ameublement", words: ["canape", "fauteuil", "table", "chaise", "lit", "matelas", "armoire", "meuble", "commode", "etagere", "buffet", "banc"] },
  { id: "mode-femme", words: ["femme", "robe", "jupe", "blouse", "sac a main", "escarpin"] },
  { id: "mode-homme", words: ["homme", "chemise", "costume", "pantalon homme", "cravate"] },
  { id: "mode", words: ["vetement", "robe", "chemise", "pantalon", "tshirt", "t-shirt", "jupe", "manteau", "pull", "sweat", "costume", "short", "veste", "ensemble"] },
  { id: "chaussures-maroquinerie", words: ["chaussure", "sneaker", "basket", "sandale", "botte", "escarpin", "talon", "sac a main", "sacoche", "portefeuille", "ceinture", "valise", "maroquinerie"] },
  { id: "beaute", words: ["beaute", "cosmetique", "creme", "parfum", "maquillage", "rouge a levre", "savon", "shampoing", "lotion", "serum", "deodorant", "vernis"] },
  { id: "sports-loisirs", words: ["ballon", "maillot", "velo", "bicyclette", "halteres", "raquette", "tennis", "football", "natation", "camping", "peche"] },
  { id: "jeux-video", words: ["jeu video", "jeux video", "console", "playstation", "xbox", "nintendo", "manette", "gaming"] },
  { id: "livres-papeterie", words: ["livre", "roman", "manuel", "cahier", "stylo", "crayon", "papeterie", "agenda", "encyclopedie", "bible", "coran"] },
  { id: "bebe-enfants", words: ["bebe", "poussette", "couche", "biberon", "jouet", "body", "layette"] },
  { id: "alimentation", words: ["aliment", "riz", "sucre", "farine", "cafe", "the", "pates", "conserve", "epice", "jus", "biscuit", "chocolat"] },
];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const keywordWord = (hay: string, word: string): boolean => {
  const w = norm(word);
  if (w.length < 3) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRe(w)}s?([^a-z0-9]|$)`).test(hay);
};

const keywordId = (label: string): string | null => {
  const hay = norm(label);
  for (const k of KEYWORDS) if (k.words.some((w) => keywordWord(hay, w))) return k.id;
  return null;
};

/** Classe les catǸgories plateforme par pertinence pour une catǸgorie JVC donnǸe. */
export function matchCategory(raw: string, nodes: readonly TaxonomyNodeLike[]): CategoryMatch[] {
  const parsed = parseJvcCategory(raw);
  const leafNorm = norm(parsed.label);
  const kw = keywordId(parsed.label) ?? keywordId(parsed.segments.join(" / "));
  const out: CategoryMatch[] = [];
  for (const node of nodes) {
    const nodeName = norm(node.name);
    let score = 0;
    let reason: CategoryMatch["reason"] = "path";
    const aliasHit = node.aliases?.some((a) => norm(a) === leafNorm);
    if (leafNorm && aliasHit) { score = 0.99; reason = "alias"; }
    else if (leafNorm && leafNorm === nodeName) { score = 0.98; reason = "name"; }
    else {
      if (leafNorm && nodeName && Math.min(leafNorm.length, nodeName.length) >= 4 && (leafNorm.includes(nodeName) || nodeName.includes(leafNorm))) {
        score = 0.7; reason = "name";
      }
      const leafScore = jaccard(tokens(parsed.label), tokens(node.name)) * 0.85;
      if (leafScore > score) { score = leafScore; reason = "name"; }
      const pathScore = jaccard(tokens(parsed.segments.join(" ")), tokens(node.path.join(" "))) * 0.6;
      if (pathScore > score) { score = pathScore; reason = "path"; }
    }
    if (kw && node.id === kw && score < 0.9) { score = 0.9; reason = "keyword"; }
    out.push({ id: node.id, name: node.name, path: node.path, score: Math.round(score * 1000) / 1000, reason });
  }
  return out.filter((m) => m.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
}

const SIZE: Array<[RegExp, (n: string) => string]> = [
  [/^(go|gb|gio)$/i, (n) => `${n} Go`],
  [/^(to|tb|tio)$/i, (n) => `${n} To`],
  [/^(mo|mb|mio)$/i, (n) => `${n} Mo`],
];

const canonicalSize = (s: string): string => {
  const m = /^(\d+(?:[.,]\d+)?)\s*(go|gb|gio|to|tb|tio|mo|mb|mio|g|t)$/i.exec(norm(s));
  if (!m) return "";
  const n = m[1]!.replace(",", ".");
  const unit = m[2]!;
  for (const [re, fmt] of SIZE) if (re.test(unit)) return fmt(n);
  return `${n} ${unit.toUpperCase()}`;
};

const matchEnum = (raw: string, options: readonly string[] | undefined): string | undefined => {
  if (!options || options.length === 0) return undefined;
  const target = norm(raw);
  const direct = options.find((o) => norm(o) === target);
  if (direct) return direct;
  const size = canonicalSize(raw);
  if (size) {
    const bySize = options.find((o) => canonicalSize(o) === size);
    if (bySize) return bySize;
  }
  return undefined;
};

const parseBool = (raw: string): boolean | undefined => {
  const s = norm(raw);
  if (["oui", "yes", "true", "vrai", "1"].includes(s)) return true;
  if (["non", "no", "false", "faux", "0"].includes(s)) return false;
  return undefined;
};

const parseDecimal = (raw: string): number | undefined => {
  const s = raw.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : undefined;
};

const coerce = (def: AttrDefLike, raw: string): AttributeValue | undefined => {
  const s = raw.trim();
  if (!s) return undefined;
  if (def.type === "number") return parseDecimal(s);
  if (def.type === "boolean") return parseBool(s);
  if (def.type === "enum") return matchEnum(s, def.options);
  return s.slice(0, 200);
};

/** Colonnes JVC -> attribut plateforme, appliquǸes seulement si la catǸgorie cible dǸfinit l'attribut. */
const ATTR_SOURCE: Record<string, JvcField> = {
  color: "color",
  storage: "storage",
  ram: "ram",
  screen_inches: "screen",
  condition: "condition",
};

export function mapAttributes(values: Partial<Record<JvcField, string>>, defs: readonly AttrDefLike[] | undefined): Record<string, AttributeValue> {
  const out: Record<string, AttributeValue> = {};
  if (!defs) return out;
  for (const def of defs) {
    const field = ATTR_SOURCE[def.key];
    if (!field) continue;
    const raw = values[field];
    if (raw === undefined) continue;
    const value = coerce(def, raw);
    if (value !== undefined) out[def.key] = value;
  }
  return out;
}

const stripHtml = (html: string): string =>
  html
    .replace(/<\s*br\s*\/?>/gi, " ")
    .replace(/<\s*\/\s*(p|div|li|h[1-6])\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();

export interface JvcProduct {
  /** NumǸro de ligne dans le fichier (en-tǸte = ligne 1). */
  line: number;
  title: string;
  description: string;
  sku: string;
  brand: string;
  barcode: string;
  imageUrl: string;
  jvcCategory: string;
  categoryId: string;
  categoryName: string;
  priceMinor: number | null;
  stock: number | null;
  attributes: Record<string, AttributeValue>;
  issues: string[];
}

export interface BuildOptions {
  /** Associe une catǸgorie JVC �� une catǸgorie plateforme (souvent issue de `matchCategory`). */
  resolveCategory: (jvcCategory: string) => { id: string; name: string } | null;
  nodes: readonly TaxonomyNodeLike[];
}

const priceFromJvc = (raw: string): number | null => {
  const n = parseMoney(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const stockFromJvc = (raw: string): number | null => {
  const n = parseIntLoose(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/**
 * Transforme les lignes de donnǸes JVC en produits normalisǸs. Ne devine jamais un prix ou un stock :
 * les valeurs absentes restent `null` et sont signalǸes dans `issues` (l'assistant demande une saisie).
 */
export function buildProducts(_header: string[], rows: string[][], cols: JvcCols, opts: BuildOptions): JvcProduct[] {
  const nodeById = new Map(opts.nodes.map((n) => [n.id, n] as const));
  const seenSku = new Set<string>();
  return rows.map((row, i) => {
    const at = (field: JvcField): string => {
      const idx = cols[field];
      return idx >= 0 ? (row[idx] ?? "").trim() : "";
    };
    const title = at("title").slice(0, 120);
    const jvcCategory = at("category");
    const sku = at("sku").slice(0, 40);
    const resolved = opts.resolveCategory(jvcCategory);
    const priceMinor = priceFromJvc(at("price"));
    const stock = stockFromJvc(at("stock"));
    const issues: string[] = [];
    if (!title) issues.push("Titre manquant");
    if (!resolved) issues.push(jvcCategory ? `Catégorie non reconnue : ${jvcCategory}` : "Catégorie manquante");
    if (priceMinor === null) issues.push("Prix manquant");
    if (stock === null) issues.push("Stock manquant");
    if (sku) {
      const key = sku.toLowerCase();
      if (seenSku.has(key)) issues.push("Référence en double");
      seenSku.add(key);
    }
    const node = resolved ? nodeById.get(resolved.id) : undefined;
    const attributes = mapAttributes(
      { color: at("color"), storage: at("storage"), ram: at("ram"), screen: at("screen"), condition: at("condition") },
      node?.attributes,
    );
    return {
      line: i + 2,
      title,
      description: stripHtml(at("description")).slice(0, 4000),
      sku,
      brand: stripLeadingCode(at("brand")).slice(0, 60),
      barcode: at("barcode"),
      imageUrl: at("mainImage"),
      jvcCategory,
      categoryId: resolved?.id ?? "",
      categoryName: resolved?.name ?? "",
      priceMinor,
      stock,
      attributes,
      issues,
    };
  });
}

/** Convertit un produit normalisǸ en ligne pour l'API d'import vendeur. */
export function toImportRow(p: JvcProduct, defaults: { priceMinor?: number | null; stock?: number | null } = {}): Record<string, unknown> {
  return {
    title: p.title,
    description: p.description,
    category: p.categoryId,
    sku: p.sku,
    brand: p.brand,
    attributes: p.attributes,
    priceMinor: p.priceMinor ?? defaults.priceMinor ?? null,
    stock: p.stock ?? defaults.stock ?? null,
  };
}
