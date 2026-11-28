import Link from "next/link";
import type { Category, Facets, ProductList } from "@nakul/api-client";
import { ButtonLink, EmptyState } from "@/ui";
import { hrefWith, SORTS, type CatalogueParams } from "@/lib/catalogue";
import { PAGE_SIZE } from "@/lib/site";
import { fcfa } from "@/lib/seo";
import { Filters } from "./Filters";
import { Pagination } from "./Pagination";
import { ProductGrid } from "./ProductCard";

/** Liste de produits commune aux catégories et à la recherche : filtres, filtres actifs supprimables, grille, pagination, état vide utile. */
export function CatalogueView({ base, params, list, facets, categories, storeName }: { base: string; params: CatalogueParams; list: ProductList; facets: Facets | undefined; categories: Category[]; storeName?: string | undefined }) {
  const chips: Array<{ label: string; href: string }> = [];
  const rm = (over: Partial<Record<keyof CatalogueParams, unknown>>) => hrefWith(base, params, { ...over, page: 1 });
  if (params.sort) chips.push({ label: SORTS[params.sort], href: rm({ sort: undefined }) });
  if (params.minPrice !== undefined) chips.push({ label: `Dès ${fcfa(params.minPrice)}`, href: rm({ minPrice: undefined }) });
  if (params.maxPrice !== undefined) chips.push({ label: `Jusqu'à ${fcfa(params.maxPrice)}`, href: rm({ maxPrice: undefined }) });
  if (params.store) chips.push({ label: storeName ?? params.store, href: rm({ store: undefined }) });
  if (params.brand) chips.push({ label: params.brand, href: rm({ brand: undefined }) });
  for (const [k, v] of Object.entries(params.attrs)) {
    const f = facets?.attributes.find((a) => a.key === k);
    chips.push({ label: `${f?.label ?? k} : ${f?.values.find((x) => x.value === v)?.label ?? v}`, href: rm({ attrs: Object.fromEntries(Object.entries(params.attrs).filter(([kk]) => kk !== k)) }) });
  }
  if (params.inStock) chips.push({ label: "Disponibles", href: rm({ inStock: false }) });
  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <Filters base={base} params={params} facets={facets} activeCount={chips.length} />
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <p className="mr-2 text-sm font-semibold text-ink-soft" role="status" aria-live="polite" data-testid="result-count">{list.total} produit{list.total > 1 ? "s" : ""}</p>
          {chips.map((c) => (
            <Link key={c.label} href={c.href} rel="nofollow" className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-ocean-50 px-3 text-xs font-semibold text-ocean-800 no-underline hover:bg-ocean-100" aria-label={`Retirer le filtre : ${c.label}`}>{c.label}<span aria-hidden>×</span></Link>
          ))}
        </div>
        {list.items.length === 0 ? (
          <EmptyState
            title="Aucun produit trouvé"
            action={chips.length > 0 ? <ButtonLink href={hrefWith(base, params, { sort: undefined, minPrice: undefined, maxPrice: undefined, store: undefined, inStock: false, brand: undefined, attrs: {}, page: 1 })} variant="secondary">Retirer les filtres</ButtonLink> : <ButtonLink href="/categories" variant="secondary">Parcourir les catégories</ButtonLink>}
          >
            {chips.length > 0 ? "Aucun produit ne correspond à ces filtres." : "Essayez un autre mot-clé ou parcourez les catégories."}
            {categories.length > 0 && <ul className="mt-3 flex flex-wrap justify-center gap-2">{categories.slice(0, 6).map((c) => <li key={c.slug}><Link href={`/categories/${c.slug}`} className="rounded-full border border-line-strong px-3 py-1 text-xs font-semibold text-ocean-800 no-underline hover:bg-ocean-50">{c.name}</Link></li>)}</ul>}
          </EmptyState>
        ) : (
          <>
            <h2 className="sr-only">Résultats</h2>
            <ProductGrid items={list.items} className="lg:!grid-cols-3" />
            <Pagination page={params.page} pages={pages} href={(n) => hrefWith(base, params, { page: n })} />
          </>
        )}
      </div>
    </div>
  );
}
