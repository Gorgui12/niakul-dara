import type { Product } from "@nakul/api-client";
import { absoluteUrl, SITE_NAME } from "./site";

export const truncate = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : cut.length)}…`;
};

export const fcfa = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ")} FCFA`;

export const productTitle = (p: Product) => `Prix ${fcfa(p.priceMinor)} — ${p.title}`;

export function breadcrumbLd(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: absoluteUrl(it.path) })),
  };
}

export const organizationLd = () => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: SITE_NAME,
  url: absoluteUrl("/"),
  areaServed: { "@type": "Country", name: "Sénégal" },
});

export const websiteLd = () => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SITE_NAME,
  url: absoluteUrl("/"),
  inLanguage: "fr-SN",
});

/**
 * Product + Offer à partir des SEULES données renvoyées par l'API (les mêmes que celles affichées).
 * Aucune note ni aucun avis : le modèle n'en contient pas, donc rien n'est inventé. Marque, état et caractéristiques ne sont publiés que s'ils sont renseignés.
 * Pas d'image : tant que les vendeurs ne peuvent pas en téléverser, `image` est omis (Google le recommande mais ne l'exige
 * pas pour un Product sans résultat enrichi « marchand » ; voir docs/SEO.md pour la limite d'éligibilité).
 */
export function productLd(p: Product) {
  // L'état n'est publié que s'il est renseigné par le vendeur : jamais « neuf » par défaut.
  const state = p.attributes.find((a) => a.key === "condition")?.value;
  const condition = state === "Neuf" ? "https://schema.org/NewCondition" : state === "Reconditionné" ? "https://schema.org/RefurbishedCondition" : state === "Occasion" ? "https://schema.org/UsedCondition" : null;
  const image = p.images?.[0]?.url;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    ...(p.description ? { description: p.description } : {}),
    ...(image ? { image: [image] } : {}),
    sku: p.id,
    category: p.categoryPath.map((c) => c.name).join(" > ") || p.category,
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    ...(p.attributes.length ? { additionalProperty: p.attributes.map((a) => ({ "@type": "PropertyValue", name: a.label, value: a.value })) } : {}),
    url: absoluteUrl(`/produits/${p.slug}`),
    ...(p.dimensionsMm
      ? {
          width: { "@type": "QuantitativeValue", value: p.dimensionsMm.width, unitCode: "MMT" },
          height: { "@type": "QuantitativeValue", value: p.dimensionsMm.height, unitCode: "MMT" },
          depth: { "@type": "QuantitativeValue", value: p.dimensionsMm.length, unitCode: "MMT" },
        }
      : {}),
    offers: {
      "@type": "Offer",
      url: absoluteUrl(`/produits/${p.slug}`),
      priceCurrency: p.currency,
      price: String(p.priceMinor), // XOF : pas de décimales
      availability: p.available > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      ...(condition ? { itemCondition: condition } : {}),
      seller: { "@type": "Organization", name: p.store.name },
    },
  };
}
