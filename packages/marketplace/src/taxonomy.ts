/**
 * Taxonomie du catalogue : catégories, sous-catégories, attributs et capacités, entièrement pilotés par les DONNÉES.
 * Aucun composant d'interface ne code une catégorie en dur : navigation, formulaires vendeur, fiches produit et filtres
 * sont déduits de cette structure. Les attributs propres à une catégorie (taille d'un vêtement, stockage d'un téléphone,
 * puissance d'un appareil…) ne sont JAMAIS obligatoires pour tous les produits : aucun attribut n'est requis, certains sont
 * seulement « recommandés » (ils servent à signaler une fiche incomplète, jamais à la bloquer).
 */
export type AttributeType = "text" | "number" | "enum" | "boolean";

export interface AttributeDef {
  key: string;
  label: string;
  type: AttributeType;
  /** Unité affichée après une valeur numérique (ex. « pouces », « W »). */
  unit?: string;
  /** Valeurs autorisées pour un attribut `enum`. */
  options?: readonly string[];
  /** Proposé comme filtre sur les pages de catégorie lorsque des produits ont une valeur. */
  filterable?: boolean;
  /** Recommandé pour une fiche complète (jamais bloquant). */
  recommended?: boolean;
}

/**
 * Expériences enrichies qu'une catégorie PEUT accueillir. C'est une éligibilité, pas une promesse : un produit n'a
 * l'expérience que si les données qu'elle exige existent (voir `experiencesOf` dans marketplace.ts).
 * Seule `spatial_placement` est implémentée aujourd'hui ; les autres sont préparées architecturalement (docs/CAPABILITIES-IA-AR.md).
 */
export type Capability = "spatial_placement" | "virtual_try_on" | "color_preview" | "ar_view" | "size_guide";

export interface CategoryDef {
  /** Identifiant stable = slug d'URL. Ne change jamais, même si le nom est modifié. */
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  active: boolean;
  attributes: readonly AttributeDef[];
  capabilities: readonly Capability[];
  /** Noms alternatifs reconnus à la création/import (anciens libellés, saisies courantes). */
  aliases?: readonly string[];
  /** Clé d'icône générique pour l'interface (jamais un nom de produit). */
  icon: string;
}

const A = {
  color: { key: "color", label: "Couleur", type: "text" as const, filterable: false },
  material: { key: "material", label: "Matière", type: "text" as const },
  condition: { key: "condition", label: "État", type: "enum" as const, options: ["Neuf", "Reconditionné", "Occasion"], filterable: true, recommended: true },
  warranty: { key: "warranty_months", label: "Garantie", type: "number" as const, unit: "mois" },
  clothingSize: { key: "size", label: "Taille", type: "enum" as const, options: ["XS", "S", "M", "L", "XL", "XXL", "Taille unique"], filterable: true, recommended: true },
};

const D = (c: Omit<CategoryDef, "active" | "attributes" | "capabilities" | "parentId"> & { parentId?: string | null; attributes?: readonly AttributeDef[]; capabilities?: readonly Capability[] }): CategoryDef => ({
  active: true, parentId: null, attributes: [], capabilities: [], ...c,
});

/** Taxonomie initiale (modifiable à l'exécution par l'administration : activer, désactiver, réordonner, renommer). */
export const DEFAULT_TAXONOMY: readonly CategoryDef[] = [
  D({ id: "telephones-electronique", name: "Téléphones et électronique", order: 10, icon: "device", aliases: ["Téléphones", "Électronique", "Electronique"],
    attributes: [A.condition,
      { key: "storage", label: "Stockage", type: "enum", options: ["32 Go", "64 Go", "128 Go", "256 Go", "512 Go", "1 To"], filterable: true, recommended: true },
      { key: "ram", label: "Mémoire vive", type: "enum", options: ["2 Go", "3 Go", "4 Go", "6 Go", "8 Go", "12 Go", "16 Go"], filterable: true },
      { key: "screen_inches", label: "Taille d'écran", type: "number", unit: "pouces" }, A.color, A.warranty],
    capabilities: ["color_preview"] }),
  D({ id: "smartphones", name: "Smartphones", parentId: "telephones-electronique", order: 11, icon: "device", aliases: ["Téléphone", "Smartphone"] }),
  D({ id: "audio", name: "Audio et casques", parentId: "telephones-electronique", order: 12, icon: "headphones", aliases: ["Casques", "Écouteurs"] }),
  D({ id: "accessoires-telephone", name: "Accessoires téléphone", parentId: "telephones-electronique", order: 13, icon: "device" }),
  D({ id: "informatique", name: "Informatique et accessoires", order: 20, icon: "laptop", aliases: ["Ordinateurs", "Informatique"],
    attributes: [A.condition,
      { key: "processor", label: "Processeur", type: "text", recommended: true },
      { key: "ram", label: "Mémoire vive", type: "enum", options: ["4 Go", "8 Go", "16 Go", "32 Go", "64 Go"], filterable: true, recommended: true },
      { key: "storage", label: "Stockage", type: "enum", options: ["128 Go", "256 Go", "512 Go", "1 To", "2 To"], filterable: true },
      { key: "screen_inches", label: "Taille d'écran", type: "number", unit: "pouces" }, A.warranty] }),
  D({ id: "mode", name: "Mode et vêtements", order: 30, icon: "shirt", aliases: ["Mode", "Vêtements", "Vetements"],
    attributes: [A.clothingSize, A.color, A.material], capabilities: ["size_guide", "virtual_try_on", "color_preview"] }),
  D({ id: "mode-femme", name: "Mode femme", parentId: "mode", order: 31, icon: "shirt" }),
  D({ id: "mode-homme", name: "Mode homme", parentId: "mode", order: 32, icon: "shirt" }),
  D({ id: "chaussures-maroquinerie", name: "Chaussures et maroquinerie", order: 40, icon: "bag", aliases: ["Chaussures", "Maroquinerie", "Sacs"],
    attributes: [{ key: "shoe_size", label: "Pointure", type: "number", filterable: false, recommended: true }, A.color, A.material], capabilities: ["size_guide", "virtual_try_on"] }),
  D({ id: "beaute", name: "Beauté et soins personnels", order: 50, icon: "sparkle", aliases: ["Beauté", "Beaute", "Soins"],
    attributes: [{ key: "volume_ml", label: "Contenance", type: "number", unit: "ml" },
      { key: "skin_type", label: "Type de peau", type: "enum", options: ["Tous types", "Sèche", "Grasse", "Mixte", "Sensible"], filterable: true },
      { key: "ingredients", label: "Composition", type: "text" }] }),
  D({ id: "maison-ameublement", name: "Maison et ameublement", order: 60, icon: "home", aliases: ["Maison", "Ameublement", "Meubles"],
    attributes: [A.material, A.color, { key: "assembly_required", label: "Montage nécessaire", type: "boolean", filterable: true }],
    capabilities: ["spatial_placement", "ar_view", "color_preview"] }),
  D({ id: "salon", name: "Salon", parentId: "maison-ameublement", order: 61, icon: "home" }),
  D({ id: "chambre", name: "Chambre", parentId: "maison-ameublement", order: 62, icon: "home" }),
  D({ id: "cuisine", name: "Cuisine et salle à manger", parentId: "maison-ameublement", order: 63, icon: "home", aliases: ["Cuisine"] }),
  D({ id: "rangement", name: "Rangement", parentId: "maison-ameublement", order: 64, icon: "home" }),
  D({ id: "bureau", name: "Bureau", parentId: "maison-ameublement", order: 65, icon: "home" }),
  D({ id: "decoration", name: "Décoration", parentId: "maison-ameublement", order: 66, icon: "home", aliases: ["Déco", "Deco"] }),
  D({ id: "electromenager", name: "Électroménager", order: 70, icon: "plug", aliases: ["Electromenager"],
    attributes: [{ key: "power_w", label: "Puissance", type: "number", unit: "W" },
      { key: "capacity", label: "Capacité", type: "text" },
      { key: "energy_class", label: "Classe énergétique", type: "enum", options: ["A", "B", "C", "D", "E"], filterable: true }, A.condition, A.warranty],
    capabilities: ["spatial_placement"] }),
  D({ id: "sports-loisirs", name: "Sports et loisirs", order: 80, icon: "ball", aliases: ["Sport", "Sports", "Loisirs"],
    attributes: [{ key: "sport", label: "Sport", type: "text", filterable: false }, A.clothingSize, A.condition] }),
  D({ id: "jeux-video", name: "Jeux vidéo et gaming", order: 90, icon: "gamepad", aliases: ["Gaming", "Jeux vidéo", "Jeux video"],
    attributes: [{ key: "platform", label: "Plateforme", type: "enum", options: ["PlayStation", "Xbox", "Nintendo", "PC", "Mobile", "Autre"], filterable: true, recommended: true },
      { key: "genre", label: "Genre", type: "text" }, A.condition] }),
  D({ id: "livres-papeterie", name: "Livres, fournitures et papeterie", order: 100, icon: "book", aliases: ["Livres", "Papeterie", "Fournitures"],
    attributes: [{ key: "author", label: "Auteur", type: "text" },
      { key: "language", label: "Langue", type: "enum", options: ["Français", "Anglais", "Wolof", "Arabe", "Autre"], filterable: true },
      { key: "isbn", label: "ISBN", type: "text" }] }),
  D({ id: "bebe-enfants", name: "Bébé et enfants", order: 110, icon: "baby", aliases: ["Bébé", "Bebe", "Enfants"],
    attributes: [{ key: "age_range", label: "Âge", type: "enum", options: ["0-6 mois", "6-12 mois", "1-3 ans", "3-6 ans", "6-12 ans"], filterable: true, recommended: true }, A.material] }),
  D({ id: "alimentation", name: "Alimentation et produits du quotidien", order: 120, icon: "basket", aliases: ["Alimentation", "Épicerie", "Epicerie"],
    attributes: [{ key: "net_weight_g", label: "Poids net", type: "number", unit: "g" },
      { key: "origin", label: "Origine", type: "text" },
      { key: "organic", label: "Bio", type: "boolean", filterable: true }] }),
  D({ id: "autres", name: "Autres", order: 999, icon: "box", aliases: ["Autre", "Divers"] }),
];

/** Texte comparable : minuscules, sans accents, espaces normalisés. */
export function norm(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export type AttributeValue = string | number | boolean;
export type AttributeMap = Record<string, AttributeValue>;

/** Valide une saisie d'attributs contre la définition de la catégorie. Aucun attribut n'est obligatoire. */
export function validateAttributes(defs: readonly AttributeDef[], raw: unknown): { ok: true; value: AttributeMap } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, value: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, message: "Attributs invalides" };
  const out: AttributeMap = {};
  const byKey = new Map(defs.map((d) => [d.key, d]));
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === "" || v === null || v === undefined) continue; // champ vidé = absent
    const d = byKey.get(key);
    if (!d) return { ok: false, message: `Attribut « ${key} » inconnu pour cette catégorie` };
    if (d.type === "number") {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) return { ok: false, message: `« ${d.label} » : nombre positif attendu` };
      out[key] = v;
    } else if (d.type === "boolean") {
      if (typeof v !== "boolean") return { ok: false, message: `« ${d.label} » : oui/non attendu` };
      out[key] = v;
    } else if (d.type === "enum") {
      if (typeof v !== "string" || !d.options?.includes(v)) return { ok: false, message: `« ${d.label} » : valeur non autorisée` };
      out[key] = v;
    } else {
      if (typeof v !== "string" || v.trim().length > 200) return { ok: false, message: `« ${d.label} » : texte de 200 caractères max` };
      out[key] = v.trim();
    }
  }
  return { ok: true, value: out };
}

export const formatAttribute = (d: AttributeDef, v: AttributeValue): string =>
  d.type === "boolean" ? (v ? "Oui" : "Non") : d.unit && typeof v === "number" ? `${v} ${d.unit}` : String(v);
