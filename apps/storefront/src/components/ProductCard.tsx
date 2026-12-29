import Link from "next/link";
import type { Product } from "@nakul/api-client";
import { paletteFor } from "@/lib/market-palette";
import { Badge, Cote, Price, ProductVisual, cx } from "@/ui";
import { FavoriteButton } from "./FavoriteButton";

const cm = (mm: number) => Math.round(mm / 10);

export function ProductCard({ p }: { p: Product }) {
  const d = p.dimensionsMm;
  const pal = paletteFor(p.categoryIcon, p.categorySlug || p.slug);
  const chips = p.attributes.filter((a) => a.value.length <= 24).slice(0, 2);
  return (
    <article className="group relative h-full">
      <Link href={`/produits/${p.slug}`} className="flex h-full flex-col overflow-hidden rounded-panel border border-line bg-white no-underline shadow-sm transition duration-base hover:-translate-y-1 hover:border-ocean-300 hover:shadow-pop">
        <div className="relative">
          <ProductVisual title={p.title} icon={p.categoryIcon} imageUrl={p.images?.[0]?.url ?? null} alt={p.images?.[0]?.alt} className="!rounded-none transition-transform duration-base" />
          <span className={cx("absolute bottom-2 left-2 max-w-[78%] truncate rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-sm", pal.chipClass)}>{p.category}</span>
        </div>
        <div className="flex flex-1 flex-col space-y-1.5 p-3">
          <p className="truncate text-xs font-medium text-ink-soft">{p.store.name} · {p.store.city}</p>
          <h3 className="line-clamp-2 min-h-[2.6em] font-display text-base font-semibold leading-snug text-ink group-hover:text-ocean-700">{p.title}</h3>
          {chips.length > 0 ? (
            <p className="flex flex-wrap gap-1">
              {chips.map((a) => <span key={a.key} title={`${a.label} : ${a.value}`} className={cx("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", pal.softChipClass)}>{a.value}</span>)}
            </p>
          ) : p.brand ? (
            <p className="text-xs font-semibold text-ink-soft">{p.brand}</p>
          ) : null}
          {d && <Cote label={`${cm(d.length)} × ${cm(d.width)} × ${cm(d.height)} cm`} />}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
            <Price amount={p.priceMinor} currency={p.currency} size="md" />
            {p.available === 0 ? <Badge tone="danger">Rupture de stock</Badge> : p.available <= 3 ? <Badge tone="warning">Plus que {p.available} en stock</Badge> : null}
          </div>
        </div>
      </Link>
      <FavoriteButton productId={p.id} title={p.title} className="absolute right-2 top-2 z-10 border border-line shadow-md" />
    </article>
  );
}

export function ProductGrid({ items, className = "" }: { items: Product[]; className?: string }) {
  return (
    <ul className={`grid grid-cols-2 items-stretch gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 ${className}`}>
      {items.map((p) => <li key={p.id} className="min-w-0"><ProductCard p={p} /></li>)}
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
