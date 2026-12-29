import Link from "next/link";
import type { Category, Product } from "@nakul/api-client";
import { Price, ProductVisual } from "@/ui";
import { CategoryArt } from "./MarketArt";

/** Collage visuel du hero : mosaïque colorée de rayons réels + mise en avant de produits réels (prix réels, aucune remise). */
export function HeroShowcase({ products, categories }: { products: Product[]; categories: Category[] }) {
  const tiles = categories.slice(0, 4);
  const spotlight = products.slice(0, 2);

  return (
    <div className="relative mx-auto w-full max-w-xl">
      <div className="relative overflow-hidden rounded-[28px] border-2 border-white/25 bg-[#16265c] p-3.5 shadow-pop sm:p-5">
        <div className="wax-grid-dark pointer-events-none absolute inset-0" aria-hidden />

        <div className="relative mb-3 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 rounded-full bg-teranga px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-ink">
            <span className="h-2 w-2 rounded-full bg-bougain" aria-hidden /> La place en couleurs
          </span>
          <span className="rounded-full bg-ocean-700 px-3 py-1 text-xs font-bold text-white">Dakar · Région</span>
        </div>

        {tiles.length > 0 && (
          <div className="relative grid grid-cols-2 gap-2.5 sm:gap-3">
            {tiles.map((c) => (
              <Link key={c.slug} href={`/categories/${c.slug}`} className="group overflow-hidden rounded-2xl bg-white no-underline shadow-sm transition duration-base hover:-translate-y-0.5 hover:shadow-pop">
                <CategoryArt icon={c.icon} seed={c.slug} className="aspect-[16/10]" />
                <p className="truncate px-2.5 py-2 font-display text-xs font-bold text-ink group-hover:text-ocean-700 sm:text-sm">{c.name}</p>
              </Link>
            ))}
          </div>
        )}

        {spotlight.length > 0 && (
          <ul className="relative mt-3 grid gap-2.5 sm:grid-cols-2 sm:gap-3">
            {spotlight.map((p, i) => (
              <li key={p.id}>
                <Link href={`/produits/${p.slug}`} className={`flex h-full items-center gap-2.5 rounded-2xl bg-white p-2.5 no-underline shadow-sm transition duration-base hover:-translate-y-0.5 ${i === 0 ? "sm:rotate-[-1.5deg]" : "sm:rotate-[1.5deg]"}`}>
                  <ProductVisual title={p.title} icon={p.categoryIcon} imageUrl={p.images?.[0]?.url ?? null} alt={p.images?.[0]?.alt} className="!h-16 !w-16 !shrink-0 !rounded-xl" ratio="1/1" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-xs font-bold text-ink sm:text-sm">{p.title}</span>
                    <span className="mt-0.5 block"><Price amount={p.priceMinor} currency={p.currency} size="sm" /></span>
                    <span className="mt-0.5 block truncate text-[11px] font-semibold text-ink-soft">{p.store.city}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
