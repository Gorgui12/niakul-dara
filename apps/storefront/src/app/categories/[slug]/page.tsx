import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogueView } from "@/components/CatalogueView";
import { TrackOnMount } from "@/components/TrackOnMount";
import { getCategories, getCategory, getProducts } from "@/lib/api";
import { isFiltered, parseParams, toApiQuery } from "@/lib/catalogue";
import { fcfa } from "@/lib/seo";
import { SITE_NAME } from "@/lib/site";
import { guidesForCategory } from "@/content/guides";

type Props = { params: { slug: string }; searchParams: Record<string, string | string[] | undefined> };
// La page lit les paramètres d'URL : rendu à la demande. Les DONNÉES sont en cache 60 s (lib/api.ts, étiquette « catalog », invalidée par l'API).
export const dynamic = "force-dynamic";

async function load(slug: string, raw: Props["searchParams"]) {
  const params = parseParams(raw);
  const [cats, cat, list] = await Promise.all([getCategories(), getCategory(slug), getProducts({ ...toApiQuery(params), category: slug })]);
  return { cat, list, cats, params };
}

export async function generateMetadata({ params: route, searchParams }: Props): Promise<Metadata> {
  const { cat, list, params } = await load(route.slug, searchParams);
  if (!cat) return { title: "Catégorie introuvable", robots: { index: false, follow: false } };
  const min = list?.facets?.priceMinMinor ?? null;
  const stores = list?.facets?.stores.length ?? 0;
  const title = `${cat.name} — acheter en ligne`;
  const description = `${cat.count} produit${cat.count > 1 ? "s" : ""} dans la catégorie ${cat.name}, proposé${cat.count > 1 ? "s" : ""} par ${stores} vendeur${stores > 1 ? "s" : ""}${min !== null ? `, à partir de ${fcfa(min)}` : ""}. Commande en ligne et suivi de livraison.`;
  // Stratégie : la page 1 est canonique sans paramètre ; les pages suivantes s'auto-canonisent ; toute variante filtrée ou triée n'est jamais indexée.
  const canonical = params.page > 1 ? `/categories/${cat.slug}?page=${params.page}` : `/categories/${cat.slug}`;
  return {
    title: params.page > 1 ? `${title} — page ${params.page}` : title,
    description,
    alternates: { canonical },
    robots: isFiltered(params) ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: { title, description, url: canonical, images: [{ url: "/opengraph-image", alt: SITE_NAME, width: 1200, height: 630 }] },
  };
}

export default async function CategoryPage({ params: route, searchParams }: Props) {
  const { cat, list, cats, params } = await load(route.slug, searchParams);
  if (!cat || !list) notFound();
  if (cat.slug !== route.slug) permanentRedirect(`/categories/${cat.slug}`); // /categories/Salon -> /categories/salon
  if (params.page > 1 && list.items.length === 0) notFound();
  const guides = [...new Map(cat.path.flatMap((c) => guidesForCategory(c.slug)).map((g) => [g.slug, g])).values()];
  const storeName = params.store ? list.facets?.stores.find((s) => s.slug === params.store)?.name : undefined;
  return (
    <div>
      <Breadcrumbs items={[{ name: "Catégories", path: "/categories" }, ...cat.path.map((c) => ({ name: c.name, path: `/categories/${c.slug}` }))]} />
      <TrackOnMount event="view_item_list" params={{ item_list_name: cat.name }} />
      <h1 className="font-display text-step-2 font-bold">{cat.name}</h1>
      <p className="mb-6 mt-1 max-w-prose text-ink-soft">{cat.count} produit{cat.count > 1 ? "s" : ""} proposé{cat.count > 1 ? "s" : ""} par les vendeurs de la plateforme.</p>
      {cat.children.length > 0 && (
        <nav aria-label="Sous-catégories" className="mb-6"><ul className="flex flex-wrap gap-2">{cat.children.map((c) => <li key={c.slug}><Link href={`/categories/${c.slug}`} className="inline-flex min-h-9 items-center rounded-full border border-line-strong bg-white px-4 text-sm font-semibold text-ocean-800 no-underline hover:bg-ocean-50">{c.name} <span className="ml-1.5 text-xs font-normal text-ink-mute">({c.count})</span></Link></li>)}</ul></nav>
      )}
      <CatalogueView base={`/categories/${cat.slug}`} params={params} list={list} facets={list.facets} categories={(cats ?? []).filter((c) => c.slug !== cat.slug && c.parentId === null)} storeName={storeName} />
      {guides.length > 0 && (
        <section className="mt-14" aria-labelledby="g">
          <h2 id="g" className="mb-3 font-display text-step-1 font-bold">Pour bien choisir</h2>
          <ul className="space-y-2">{guides.map((g) => <li key={g.slug}><Link href={`/guides/${g.slug}`} className="font-semibold text-ocean-700">{g.title}</Link></li>)}</ul>
        </section>
      )}
    </div>
  );
}
