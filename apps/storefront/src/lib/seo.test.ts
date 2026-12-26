import { describe, expect, it } from "vitest";
import type { Product } from "@nakul/api-client";
import { safeJsonLd } from "./jsonld";
import { breadcrumbLd, fcfa, productLd, productTitle, truncate } from "./seo";

const product: Product = {
  id: "p1", slug: "canape-3-places", title: "Canapé 3 places", description: "Un canapé.", category: "Salon", categorySlug: "salon", categoryPath: [{ slug: "maison-ameublement", name: "Maison et ameublement" }, { slug: "salon", name: "Salon" }], categoryIcon: "home", brand: "", attributes: [], experiences: [],
  priceMinor: 250000, currency: "XOF", dimensionsMm: { length: 2000, width: 900, height: 850 }, available: 3, updatedAt: 1,
  images: [],
  store: { id: "s1", slug: "maison", name: "Maison", city: "Dakar" },
} as Product;

describe("safeJsonLd", () => {
  it("empêche la fermeture de la balise script par un contenu vendeur hostile", () => {
    const out = safeJsonLd({ name: "</script><script>alert(1)</script> & co" });
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toContain("&");
    expect(JSON.parse(out).name).toBe("</script><script>alert(1)</script> & co"); // aller-retour sans perte
  });
  it("échappe les séparateurs de ligne Unicode", () => {
    const out = safeJsonLd({ a: "x\u2028y\u2029z" });
    expect(new RegExp("[\\u2028\\u2029]").test(out)).toBe(false);
    expect(JSON.parse(out).a).toBe("x\u2028y\u2029z");
  });
});

describe("productLd", () => {
  it("reprend exactement prix, devise et disponibilité de l'API", () => {
    const ld = productLd(product);
    expect(ld.offers.price).toBe("250000");
    expect(ld.offers.priceCurrency).toBe("XOF");
    expect(ld.offers.availability).toBe("https://schema.org/InStock");
    expect(ld.name).toBe("Canapé 3 places");
  });
  it("indique rupture quand le stock est nul", () => {
    expect(productLd({ ...product, available: 0 }).offers.availability).toBe("https://schema.org/OutOfStock");
  });
  it("n'invente ni note, ni avis, ni marque, ni image, ni état quand rien n'est renseigné", () => {
    const ld = productLd(product);
    for (const k of ["aggregateRating", "review", "brand", "image", "gtin", "additionalProperty"]) expect(Object.keys(ld)).not.toContain(k);
    expect(ld.offers).not.toHaveProperty("itemCondition"); // jamais « neuf » par défaut
    expect(ld.category).toBe("Maison et ameublement > Salon");
  });
  it("publie marque, caractéristiques et état uniquement s'ils sont renseignés par le vendeur", () => {
    const ld = productLd({ ...product, brand: "Sahel Mobile", attributes: [{ key: "condition", label: "État", value: "Reconditionné" }, { key: "storage", label: "Stockage", value: "64 Go" }] });
    expect(ld.brand).toEqual({ "@type": "Brand", name: "Sahel Mobile" });
    expect(ld.additionalProperty).toEqual([{ "@type": "PropertyValue", name: "État", value: "Reconditionné" }, { "@type": "PropertyValue", name: "Stockage", value: "64 Go" }]);
    expect(ld.offers.itemCondition).toBe("https://schema.org/RefurbishedCondition");
  });
  it("publie l'image du vendeur avec une transformation de largeur", () => {
    const ld = productLd({ ...product, images: [{ url: "https://res.cloudinary.com/nakul-demo/image/upload/v1/nakul/products/p1/abc.png", alt: "Canapé" }] });
    expect(ld.image).toEqual(["https://res.cloudinary.com/nakul-demo/image/upload/f_auto,q_auto,w_1200/v1/nakul/products/p1/abc.png"]);
  });
  it("omet la description et les dimensions absentes", () => {
    const ld = productLd({ ...product, description: "", dimensionsMm: null } as Product);
    expect(ld).not.toHaveProperty("description");
    expect(ld).not.toHaveProperty("width");
  });
});

describe("productTitle", () => {
  it("met le prix en tête du titre pour les requêtes « prix »", () => {
    expect(productTitle(product).replace(/\s/g, " ")).toBe("Prix 250 000 FCFA — Canapé 3 places");
  });
});

describe("breadcrumbLd / truncate / fcfa", () => {
  it("numérote les éléments et produit des URL absolues", () => {
    const ld = breadcrumbLd([{ name: "A", path: "/a" }, { name: "B", path: "/b" }]);
    expect(ld.itemListElement.map((i) => i.position)).toEqual([1, 2]);
    expect(ld.itemListElement[0]!.item).toMatch(/^https?:\/\/.+\/a$/);
  });
  it("tronque proprement sans dépasser", () => {
    const t = truncate("mot ".repeat(100), 60);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.endsWith("…")).toBe(true);
    expect(truncate("court", 60)).toBe("court");
  });
  it("formate les FCFA sans décimales", () => {
    expect(fcfa(250000).replace(/\s/g, " ")).toBe("250 000 FCFA");
  });
});
