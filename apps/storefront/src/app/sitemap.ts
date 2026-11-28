import type { MetadataRoute } from "next";
import { getFeed, getHelpArticles } from "@/lib/api";
import { GUIDES } from "@/content/guides";
import { absoluteUrl } from "@/lib/site";
import { PAGE_SIZE } from "@/lib/site";

// Généré à la demande depuis le catalogue réel : suit les ajouts, modifications (lastmod) et suppressions.
export const revalidate = 300;
export const dynamic = "force-dynamic";

// Limite du protocole : 50 000 URL par fichier. Au-delà, passer à `generateSitemaps` (voir docs/SEO.md).
const MAX_URLS = 50_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const feed = await getFeed();
  const staticPages = ["/", "/categories", "/guides", "/aide", "/livraison", "/retours-remboursements", "/a-propos", "/contact", "/faq"];
  const urls: MetadataRoute.Sitemap = staticPages.map((p) => ({ url: absoluteUrl(p) }));
  for (const g of GUIDES) urls.push({ url: absoluteUrl(`/guides/${g.slug}`), lastModified: g.updated });
  if (feed) {
    for (const c of feed.categories) {
      urls.push({ url: absoluteUrl(`/categories/${c.slug}`) });
      const pages = Math.ceil(c.count / PAGE_SIZE);
      for (let n = 2; n <= pages; n++) urls.push({ url: absoluteUrl(`/categories/${c.slug}?page=${n}`) });
    }
    for (const s of feed.stores) urls.push({ url: absoluteUrl(`/vendeurs/${s.slug}`) });
    for (const p of feed.products) urls.push({ url: absoluteUrl(`/produits/${p.slug}`), lastModified: new Date(p.updatedAt) });
  }
  if (urls.length > MAX_URLS) throw new Error(`Sitemap > ${MAX_URLS} URL : activer la segmentation`);
  const help = (await getHelpArticles().catch(() => [])) ?? [];
  for (const a of help) urls.push({ url: absoluteUrl(`/aide/${a.slug}`) });
  return urls;
}
