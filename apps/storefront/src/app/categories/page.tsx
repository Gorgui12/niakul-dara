import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, cx } from "@/ui";
import { CategoryArt } from "@/components/MarketArt";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { paletteFor } from "@/lib/market-palette";
import { getCategories } from "@/lib/api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Toutes les catégories",
  description: "Parcourez toutes les catégories ÑAKUL DARA : téléphones, mode, maison et plus, proposées par des vendeurs de la région de Dakar.",
  alternates: { canonical: "/categories" },
};

export default async function CategoriesPage() {
  const cats = await getCategories();
  const roots = (cats ?? []).filter((c) => c.parentId === null);
  return (
    <div>
      <Breadcrumbs items={[{ name: "Catégories", path: "/categories" }]} />
      <h1 className="mb-6 font-display text-step-2 font-bold">Toutes les catégories</h1>
      {roots.length === 0 ? <EmptyState title="Aucune catégorie pour le moment" /> : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {roots.map((c) => {
            const kids = (cats ?? []).filter((k) => k.parentId === c.slug);
            const pal = paletteFor(c.icon, c.slug);
            return (
              <li key={c.slug} className="overflow-hidden rounded-panel border border-line bg-white p-3 shadow-sm transition duration-base hover:shadow-pop">
                <Link href={`/categories/${c.slug}`} className="group block no-underline">
                  <CategoryArt icon={c.icon} seed={c.slug} className="rounded-ctl" />
                  <p className="mt-2.5 px-1 font-display text-step-1 font-semibold text-ink group-hover:text-ocean-700">{c.name}</p>
                  <p className="px-1"><span className={cx("mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", pal.softChipClass)}>{c.count} produit{c.count > 1 ? "s" : ""}</span></p>
                </Link>
                {kids.length > 0 && <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 pb-1 text-sm">{kids.map((k) => <li key={k.slug}><Link href={`/categories/${k.slug}`} className="text-ocean-700">{k.name}</Link></li>)}</ul>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
