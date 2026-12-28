export const SITE_NAME = "ÑAKUL DARA";
export const SITE_TAGLINE = "La marketplace multi-vendeurs de la région de Dakar";

/** URL publique du site. En production elle doit être définie (canoniques, sitemap, Open Graph). */
export const SITE_URL = (process.env["NEXT_PUBLIC_SITE_URL"] ?? "http://localhost:5173").replace(/\/+$/, "");

export const absoluteUrl = (path: string) => `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;

export const CONTACT = {
  email: process.env["NEXT_PUBLIC_CONTACT_EMAIL"] || null,
  phone: process.env["NEXT_PUBLIC_CONTACT_PHONE"] || null,
};

/** Nombre de produits par page de catégorie / recherche. */
export const PAGE_SIZE = 12;
