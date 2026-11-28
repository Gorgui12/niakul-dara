import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * On bloque uniquement ce qui est privé ou sans valeur pour la recherche. On ne bloque PAS /_next/ : Google a besoin des
 * scripts et styles pour rendre les pages. Les résultats de recherche interne sont en `noindex` (méta), pas en `Disallow`,
 * afin que Google puisse lire la directive.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/panier", "/commande", "/commandes", "/connexion", "/inscription", "/compte", "/favoris", "/api/", "/dev/"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
