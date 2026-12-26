import Link from "next/link";
import type { Product } from "@nakul/api-client";
import { Badge, Cote, Price, ProductVisual } from "@/ui";
import { FavoriteButton } from "./FavoriteButton";

const cm = (mm: number) => Math.round(mm / 10);

export function ProductCard({ p }: { p: Product }) {
  const d = p.dimensionsMm;
  return (
    <article className="group relative">
      <Link href={`/produits/${p.slug}`} className="block rounded-panel no-underline">
        <ProductVisual title={p.title} icon={p.categoryIcon} imageUrl={p.images?.[0]?.url ?? null} alt={p.images?.[0]?.alt} className="transition-colors duration-base group-hover:bg-ocean-100" />
        <div className="mt-3 space-y-1.5">
          <p className="text-xs text-ink-mute">{p.store.name} · {p.store.city}</p>
          <h3 className="line-clamp-2 min-h-[2.6em] font-display text-base font-semibold leading-snug text-ink group-hover:text-ocean-700">{p.title}</h3>
          {d && <Cote label={`${cm(d.length)} × ${cm(d.width)} × ${cm(d.height)} cm`} />}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <Price amount={p.priceMinor} currency={p.currency} size="md" />
            {p.available === 0 ? <Badge tone="danger">Rupture de stock</Badge> : p.available <= 3 ? <Badge tone="warning">Plus que {p.available} en stock</Badge> : null}
          </div>
        </div>
      </Link>
      <FavoriteButton productId={p.id} title={p.title} className="absolute right-2 top-2" />
    </article>
  );
}

export function ProductGrid({ items, className = "" }: { items: Product[]; className?: string }) {
  return (
    <ul className={`grid grid-cols-2 gap-x-3 gap-y-7 sm:gap-x-5 md:grid-cols-3 lg:grid-cols-4 ${className}`}>
      {items.map((p) => <li key={p.id}><ProductCard p={p} /></li>)}
    </ul>
  );
}

export function ProductGridSkeleton({ n = 8 }: { n?: number }) {
  return (
    <ul aria-hidden className="grid grid-cols-2 gap-x-3 gap-y-7 sm:gap-x-5 md:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: n }, (_, i) => <li key={i} className="space-y-2"><div className="skeleton aspect-[4/3]" /><div className="skeleton h-3 w-1/2" /><div className="skeleton h-4 w-4/5" /><div className="skeleton h-5 w-1/3" /></li>)}
    </ul>
  );
}
