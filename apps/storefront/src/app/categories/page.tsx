import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, ProductVisual } from "@/ui";
import { Breadcrumbs } from "@/components/Breadcrumbs";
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
            return (
              <li key={c.slug} className="rounded-panel border border-line bg-white p-3">
                <Link href={`/categories/${c.slug}`} className="group block no-underline">
                  <ProductVisual title={c.name} icon={c.icon} className="!aspect-[3/1]" />
                  <p className="mt-2 px-1 font-display text-step-1 font-semibold text-ink group-hover:text-ocean-700">{c.name}</p>
                  <p className="px-1 text-sm text-ink-mute">{c.count} produit{c.count > 1 ? "s" : ""}</p>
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
