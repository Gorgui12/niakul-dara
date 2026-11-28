import { describe, expect, it } from "vitest";
import {
  buildProducts,
  detectColumns,
  mapAttributes,
  matchCategory,
  parseJvcCategory,
  stripLeadingCode,
  type TaxonomyNodeLike,
} from "./jvc.js";

const NODES: TaxonomyNodeLike[] = [
  { id: "telephones-electronique", name: "Téléphones et électronique", path: ["Téléphones et électronique"], aliases: ["Téléphones", "Électronique"] },
  { id: "smartphones", name: "Smartphones", path: ["Téléphones et électronique", "Smartphones"], aliases: ["Téléphone"] },
  { id: "audio", name: "Audio et casques", path: ["Téléphones et électronique", "Audio et casques"], aliases: ["Casques"] },
  {
    id: "informatique",
    name: "Informatique et accessoires",
    path: ["Informatique et accessoires"],
    aliases: ["Ordinateurs", "Informatique"],
    attributes: [
      { key: "condition", type: "enum", options: ["Neuf", "Reconditionné", "Occasion"] },
      { key: "ram", type: "enum", options: ["4 Go", "8 Go", "16 Go", "32 Go", "64 Go"] },
      { key: "storage", type: "enum", options: ["128 Go", "256 Go", "512 Go", "1 To", "2 To"] },
      { key: "screen_inches", type: "number", unit: "pouces" },
    ],
  },
  { id: "alimentation", name: "Alimentation et produits du quotidien", path: ["Alimentation et produits du quotidien"], aliases: ["Épicerie"] },
  { id: "autres", name: "Autres", path: ["Autres"], aliases: ["Divers"] },
];

describe("detectColumns", () => {
  it("reconnaît les colonnes JVC et privilégie les libellés FR", () => {
    const cols = detectColumns(["Sid", "Name", "Name_FR", "Description_FR", "SellerSKU", "Brand", "PrimaryCategory", "storage_capacity", "system_memory", "display_size", "variation", "color_FR"]);
    expect(cols.title).toBe(2);
    expect(cols.description).toBe(3);
    expect(cols.sku).toBe(4);
    expect(cols.brand).toBe(5);
    expect(cols.category).toBe(6);
    expect(cols.storage).toBe(7);
    expect(cols.ram).toBe(8);
    expect(cols.screen).toBe(9);
    expect(cols.condition).toBe(10);
    expect(cols.color).toBe(11);
    expect(cols.price).toBe(-1);
    expect(cols.stock).toBe(-1);
  });

  it("reconnaît les colonnes de prix/stock d'un export personnalisé", () => {
    const cols = detectColumns(["Nom", "Référence", "Prix", "Quantité"]);
    expect([cols.title, cols.sku, cols.price, cols.stock]).toEqual([0, 1, 2, 3]);
  });
});

describe("stripLeadingCode", () => {
  it("retire le code numérique Jumia", () => {
    expect(stripLeadingCode("1054091 - Hp")).toBe("Hp");
    expect(stripLeadingCode("Sans code")).toBe("Sans code");
  });
});

describe("parseJvcCategory", () => {
  it("sépare le code et le chemin", () => {
    const c = parseJvcCategory("1003803 - Informatique / Ordinateurs / 2 en 1 ordinateurs portables");
    expect(c.code).toBe("1003803");
    expect(c.label).toBe("2 en 1 ordinateurs portables");
    expect(c.segments).toHaveLength(3);
  });
});

describe("matchCategory", () => {
  it("associe une catégorie par mot-clé", () => {
    expect(matchCategory("1003803 - 2 in 1 Laptops", NODES)[0]?.id).toBe("informatique");
    expect(matchCategory("Audio / Casques bluetooth", NODES)[0]?.id).toBe("audio");
    expect(matchCategory("1000 - Smartphones", NODES)[0]?.id).toBe("smartphones");
    expect(matchCategory("Alimentation / Riz", NODES)[0]?.id).toBe("alimentation");
  });

  it("associe une catégorie par nom exact", () => {
    expect(matchCategory("Autres", NODES)[0]?.id).toBe("autres");
  });
});

describe("mapAttributes", () => {
  const defs = NODES.find((n) => n.id === "informatique")!.attributes;
  it("normalise les unités de capacité", () => {
    expect(mapAttributes({ storage: "256GB", ram: "8 gb", screen: "14", condition: "Reconditionné" }, defs)).toEqual({
      storage: "256 Go",
      ram: "8 Go",
      screen_inches: 14,
      condition: "Reconditionné",
    });
  });

  it("ignore les valeurs absentes ou non valides", () => {
    expect(mapAttributes({ storage: "999 ZB", color: "Noir" }, defs)).toEqual({});
  });
});

describe("buildProducts", () => {
  const header = ["Name_FR", "Description_FR", "SellerSKU", "Brand", "PrimaryCategory", "storage_capacity", "variation", "color_FR"];
  const cols = detectColumns(header);
  const resolve = (raw: string) => {
    const m = matchCategory(raw, NODES)[0];
    return m ? { id: m.id, name: m.name } : null;
  };

  it("produit des lignes avec attributs convertis et prix/stock à saisir", () => {
    const rows = [
      ["HP Pavilion 14", "<p>Bel <b>ordinateur</b></p>", "HP-14", "1054091 - Hp", "1003803 - 2 in 1 Laptops", "256GB", "Reconditionné", "Noir"],
      ["", "", "HP-14", "Hp", "Catégorie inconnue", "", "", ""],
    ];
    const [a, b] = buildProducts(header, rows, cols, { resolveCategory: resolve, nodes: NODES });
    expect(a).toMatchObject({
      line: 2,
      title: "HP Pavilion 14",
      description: "Bel ordinateur",
      sku: "HP-14",
      brand: "Hp",
      categoryId: "informatique",
      categoryName: "Informatique et accessoires",
      priceMinor: null,
      stock: null,
    });
    expect(a!.attributes).toEqual({ storage: "256 Go", condition: "Reconditionné" });
    expect(a!.issues).toEqual(["Prix manquant", "Stock manquant"]);

    expect(b!.issues).toContain("Titre manquant");
    expect(b!.issues).toContain("Catégorie non reconnue : Catégorie inconnue");
    expect(b!.issues).toContain("Référence en double");
  });

  it("lit un prix et un stock fournis", () => {
    const header2 = ["Name_FR", "SellerSKU", "PrimaryCategory", "price", "quantity"];
    const cols2 = detectColumns(header2);
    const [p] = buildProducts(header2, [["Téléphone", "SKU-1", "Smartphones", "1 200 000", "12"]], cols2, { resolveCategory: resolve, nodes: NODES });
    expect(p!.priceMinor).toBe(1200000);
    expect(p!.stock).toBe(12);
    expect(p!.categoryId).toBe("smartphones");
    expect(p!.issues).toEqual([]);
  });
});
