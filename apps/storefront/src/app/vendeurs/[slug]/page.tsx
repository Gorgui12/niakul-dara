import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ProductGrid } from "@/components/ProductCard";
import { getStore } from "@/lib/api";
import { truncate } from "@/lib/seo";

type Props = { params: { slug: string } };
export const revalidate = 60;
export const dynamicParams = true;
export function generateStaticParams() { return []; }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await getStore(params.slug);
  if (!s) return { title: "Vendeur introuvable", robots: { index: false, follow: false } };
  return {
    title: `${s.name} — boutique à ${s.city}`,
    description: truncate(`${s.name}, vendeur à ${s.city} sur ÑAKUL DARA : ${s.productCount} produit${s.productCount > 1 ? "s" : ""} en vente.`, 158),
    alternates: { canonical: `/vendeurs/${s.slug}` },
    // Une boutique sans produit visible n'a aucun contenu utile : pas d'indexation.
    robots: s.productCount > 0 ? { index: true, follow: true } : { index: false, follow: true },
  };
}

export default async function StorePage({ params }: Props) {
  const s = await getStore(params.slug);
  if (!s) notFound();
  return (
    <div>
      <Breadcrumbs items={[{ name: s.name, path: `/vendeurs/${s.slug}` }]} />
      <h1 className="font-display text-step-2 font-bold">{s.name}</h1>
      <p className="mb-6 mt-1 text-ink-soft">Vendeur à {s.city} · {s.productCount} produit{s.productCount > 1 ? "s" : ""} en vente. Le prix, le stock et la livraison sont gérés par ÑAKUL DARA ; la commande est préparée par le vendeur.</p>
      <ProductGrid items={s.products} />
    </div>
  );
}
