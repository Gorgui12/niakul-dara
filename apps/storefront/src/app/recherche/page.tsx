import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { CatalogueView } from "@/components/CatalogueView";
import { TrackOnMount } from "@/components/TrackOnMount";
import { ServerError } from "@/components/ServerError";
import { getCategories, getProducts } from "@/lib/api";
import { parseParams, toApiQuery } from "@/lib/catalogue";

type Props = { searchParams: Record<string, string | string[] | undefined> };
export const dynamic = "force-dynamic";

// Les résultats de recherche interne ne sont JAMAIS indexés (espace infini de pages quasi vides) ; les liens restent suivis.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { q } = parseParams(searchParams);
  return { title: q ? `Recherche : ${q}` : "Tous les produits", robots: { index: false, follow: true }, alternates: { canonical: "/recherche" } };
}

export default async function SearchPage({ searchParams }: Props) {
  const params = parseParams(searchParams);
  const [list, cats] = await Promise.all([getProducts(toApiQuery(params)), getCategories()]);
  if (!list) return <ServerError />;
  const storeName = params.store ? list.facets?.stores.find((s) => s.slug === params.store)?.name : undefined;
  return (
    <div>
      <Breadcrumbs items={[{ name: "Recherche", path: "/recherche" }]} />
      <h1 className="mb-6 font-display text-step-2 font-bold">{params.q ? `Résultats pour « ${params.q} »` : "Tous les produits"}</h1>
      {params.q && <TrackOnMount event={list.total === 0 ? "search_no_results" : "search"} params={{ search_term: params.q, results: list.total }} />}
      <CatalogueView base="/recherche" params={params} list={list} facets={list.facets} categories={cats ?? []} storeName={storeName} />
    </div>
  );
}
