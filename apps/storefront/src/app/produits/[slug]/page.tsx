import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ProductVisual, Cote } from "@/ui";
import { BuyInfo } from "@/components/BuyInfo";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ProductGrid } from "@/components/ProductCard";
import { TrackOnMount } from "@/components/TrackOnMount";
import { getProduct, getProducts } from "@/lib/api";
import { JsonLd } from "@/lib/jsonld";
import { fcfa, productLd, productTitle, truncate } from "@/lib/seo";
import { ProductBuy } from "./ProductBuy";

type Props = { params: { slug: string } };
export const revalidate = 60;
export const dynamicParams = true;
export function generateStaticParams() { return []; }

const cm = (mm: number) => `${mm / 10} cm`;
const mm10 = (mm: number) => mm / 10;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await getProduct(params.slug);
  // Produit inexistant, supprimé ou non publié : jamais indexé (la page répond aussi 404).
  if (!p) return { title: "Produit introuvable", robots: { index: false, follow: false } };
  const dims = p.dimensionsMm ? ` Dimensions : ${cm(p.dimensionsMm.length)} × ${cm(p.dimensionsMm.width)} × ${cm(p.dimensionsMm.height)}.` : "";
  const base = p.description.trim() || `${p.title}, catégorie ${p.category}, vendu par ${p.store.name} (${p.store.city}).`;
  const description = truncate(`${base} ${fcfa(p.priceMinor)}.${dims}`, 158);
  const title = productTitle(p);
  const url = `/produits/${p.slug}`;
  const image = p.images?.[0]?.url ?? `${url}/opengraph-image`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website", images: [{ url: image, alt: p.title, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image, alt: p.title }] },
  };
}

export default async function ProductPage({ params }: Props) {
  const p = await getProduct(params.slug);
  if (!p) notFound();
  if (p.slug !== params.slug) permanentRedirect(`/produits/${p.slug}`); // ancienne URL par identifiant -> slug
  const related = (await getProducts({ category: p.categorySlug, limit: 5 }))?.items.filter((x) => x.id !== p.id).slice(0, 4) ?? [];
  const d = p.dimensionsMm;
  return (
    <article className="pb-20 lg:pb-0">
      <Breadcrumbs items={[{ name: "Catégories", path: "/categories" }, ...p.categoryPath.map((c) => ({ name: c.name, path: `/categories/${c.slug}` })), { name: p.title, path: `/produits/${p.slug}` }]} />
      <JsonLd data={productLd(p)} />
      <TrackOnMount event="view_item" params={{ currency: p.currency, value: p.priceMinor, items: [{ item_id: p.id, item_name: p.title, item_category: p.category, price: p.priceMinor }] }} />
      <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12">
        <div>
          {/* Galerie : une seule image de remplacement tant que les vendeurs ne téléversent pas de photos ; la structure accueillera plusieurs images. */}
          <ProductVisual title={p.title} icon={p.categoryIcon} ratio="4/3" className="!aspect-[16/10] !rounded-panel sm:!aspect-[4/3]" />
          {d && <div className="mt-4 flex justify-center"><Cote label={`${mm10(d.length)} × ${mm10(d.width)} × ${mm10(d.height)} cm (L × l × H)`} className="!text-sm" /></div>}
        </div>
        <div className="space-y-6">
          <div>
            <p className="text-sm text-ink-mute">Vendu par <Link className="font-semibold text-ocean-700" href={`/vendeurs/${p.store.slug}`}>{p.store.name}</Link> · {p.store.city} · <Link className="text-ocean-700" href={`/categories/${p.categorySlug}`}>{p.category}</Link>{p.brand && <> · {p.brand}</>}</p>
            <h1 className="mt-1 font-display text-step-2 font-bold">{p.title}</h1>
          </div>
          <ProductBuy initial={p} />
          <BuyInfo />
        </div>
      </div>

      <div className="mt-12 grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-12">
        <section aria-labelledby="desc">
          <h2 id="desc" className="mb-3 font-display text-step-1 font-bold">Description</h2>
          {p.description ? <p className="max-w-prose whitespace-pre-line text-ink-soft">{p.description}</p> : <p className="text-ink-mute">Le vendeur n'a pas ajouté de description.</p>}
        </section>
        <section aria-labelledby="carac">
          <h2 id="carac" className="mb-3 font-display text-step-1 font-bold">Caractéristiques</h2>
          <dl className="divide-y divide-line rounded-panel border border-line bg-white text-sm">
            <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Catégorie</dt><dd className="font-semibold">{p.category}</dd></div>
            {p.brand && <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Marque</dt><dd className="font-semibold">{p.brand}</dd></div>}
            {p.attributes.map((a) => <div key={a.key} className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">{a.label}</dt><dd className="font-semibold">{a.value}</dd></div>)}
            {d && (
              <>
                <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Longueur</dt><dd className="font-semibold">{mm10(d.length)} cm</dd></div>
                <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Largeur</dt><dd className="font-semibold">{mm10(d.width)} cm</dd></div>
                <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Hauteur</dt><dd className="font-semibold">{mm10(d.height)} cm</dd></div>
              </>
            )}
            <div className="flex justify-between gap-4 p-3"><dt className="text-ink-mute">Vendeur</dt><dd className="font-semibold">{p.store.name}, {p.store.city}</dd></div>
          </dl>
          {d && p.experiences.some((e) => e.id === "spatial_placement") && <p className="mt-3 text-sm text-ink-soft">Mesurez votre pièce et le passage de la porte avant d'acheter : voir notre <Link className="font-semibold text-ocean-700" href="/guides/mesurer-sa-piece-avant-d-acheter-des-meubles">guide de mesure</Link>.</p>}
        </section>
      </div>

      {related.length > 0 && (
        <section className="mt-14" aria-labelledby="rel">
          <h2 id="rel" className="mb-5 font-display text-step-1 font-bold">Dans la même catégorie</h2>
          <ProductGrid items={related} />
        </section>
      )}
    </article>
  );
}
