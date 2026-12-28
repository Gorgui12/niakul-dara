import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, EmptyState, IconReturn, IconShield, IconStore, IconTruck, ProductVisual } from "@/ui";
import { HeroArt } from "@/components/HeroArt";
import { ProductGrid } from "@/components/ProductCard";
import { getCategories, getFeed, getProducts, getStore } from "@/lib/api";
import { GUIDES } from "@/content/guides";
import { fcfa } from "@/lib/seo";

// Rendu à chaque requête (aucune dépendance à l'API au build) ; les DONNÉES, elles, viennent du cache Next (60 s + invalidation).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "ÑAKUL DARA — La marketplace à Dakar" },
  description: "Téléphones, mode, maison et plus : comparez les produits de vendeurs de la région de Dakar, commandez en ligne et suivez votre livraison.",
  alternates: { canonical: "/" },
  openGraph: { title: "ÑAKUL DARA — La marketplace à Dakar", url: "/" },
};

const assurances = [
  { icon: IconStore, title: "Vendeurs validés", text: "Chaque boutique est examinée par l'équipe ÑAKUL DARA avant que ses produits n'apparaissent." },
  { icon: IconShield, title: "Paiement vérifié", text: "Une commande n'est traitée qu'une fois le paiement confirmé par le prestataire. Pas de paiement à la livraison pour l'instant." },
  { icon: IconTruck, title: "Suivi de commande", text: "Chaque colis a son état dans votre compte, de la préparation à la remise." },
  { icon: IconReturn, title: "Retours encadrés", text: "Rétractation et demande de retour : les règles sont écrites avant l'achat.", href: "/retours-remboursements" },
];

export default async function Home() {
  const [recent, cats, feed] = await Promise.all([getProducts({ limit: 8, sort: "new" }), getCategories(), getFeed()]);
  const items = recent?.items ?? [];
  const roots = (cats ?? []).filter((c) => c.parentId === null);
  // Rayons : les familles les mieux fournies du catalogue réel (jamais une liste figée).
  const aisles = (await Promise.all(roots.filter((c) => c.count >= 2).sort((a, b) => b.count - a.count).slice(0, 3).map(async (c) => ({ cat: c, list: await getProducts({ category: c.slug, limit: 4, sort: "new" }) })))).filter((x) => x.list && x.list.items.length > 0);
  const stores = (await Promise.all((feed?.stores ?? []).slice(0, 4).map((s) => getStore(s.slug)))).filter((s) => s !== null);
  const minPrice = items.length ? Math.min(...items.map((p) => p.priceMinor)) : null;

  return (
    <div className="space-y-14 sm:space-y-20">
      <section className="grid items-center gap-8 md:grid-cols-[1.15fr_1fr]">
        <div>
          <h1 className="font-display text-step-3 font-extrabold text-ocean-900">Tout ce qu'il vous faut, auprès de vendeurs de la région de Dakar.</h1>
          <p className="mt-4 max-w-prose text-step-1 text-ink-soft">Comparez les produits de plusieurs boutiques, commandez en ligne et suivez votre livraison depuis votre compte.</p>
          <form action="/recherche" method="get" role="search" className="mt-6 flex max-w-xl gap-2">
            <label htmlFor="home-q" className="sr-only">Rechercher un produit</label>
            <input id="home-q" name="q" type="search" maxLength={100} placeholder="Rechercher un produit, une marque, une catégorie…" className="min-h-12 w-full rounded-ctl border border-line-strong bg-white px-4 text-base" />
            <button type="submit" className="min-h-12 shrink-0 rounded-ctl bg-ocean-600 px-5 font-semibold text-white hover:bg-ocean-700">Rechercher</button>
          </form>
          <div className="mt-4 flex flex-wrap gap-3">
            <ButtonLink href="/categories" variant="secondary">Voir les catégories</ButtonLink>
          </div>
          {minPrice !== null && <p className="mt-4 text-sm text-ink-mute">{recent?.total} produit{(recent?.total ?? 0) > 1 ? "s" : ""} en ligne, à partir de {fcfa(minPrice)}.</p>}
        </div>
        <div className="hidden md:block"><HeroArt /></div>
      </section>

      {roots.length > 0 && (
        <section aria-labelledby="cats">
          <div className="mb-5 flex items-end justify-between gap-4">
            <h2 id="cats" className="font-display text-step-2 font-bold">Parcourir par catégorie</h2>
            <Link href="/categories" className="shrink-0 text-sm font-semibold text-ocean-700">Tout voir</Link>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-5">
            {roots.map((c) => (
              <li key={c.slug}>
                <Link href={`/categories/${c.slug}`} className="group block rounded-panel border border-line bg-white p-2 no-underline transition-colors duration-fast hover:border-ocean-400">
                  <ProductVisual title={c.name} icon={c.icon} className="!aspect-[3/2]" />
                  <p className="mt-2 px-1 font-display font-semibold text-ink group-hover:text-ocean-700">{c.name}</p>
                  <p className="px-1 pb-1 text-xs text-ink-mute">{c.count} produit{c.count > 1 ? "s" : ""}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="prods">
        <div className="mb-5 flex items-end justify-between gap-4">
          <h2 id="prods" className="font-display text-step-2 font-bold">Nouveautés</h2>
          <Link href="/recherche?sort=new" className="shrink-0 text-sm font-semibold text-ocean-700">Voir plus</Link>
        </div>
        {items.length === 0 ? <EmptyState title="Aucun produit pour le moment" action={<ButtonLink href="/guides" variant="secondary">Lire les guides</ButtonLink>}>Les vendeurs n'ont pas encore publié de produits.</EmptyState> : <ProductGrid items={items} />}
      </section>

      {aisles.map(({ cat, list }) => (
        <section key={cat.slug} aria-labelledby={`aisle-${cat.slug}`}>
          <div className="mb-5 flex items-end justify-between gap-4">
            <h2 id={`aisle-${cat.slug}`} className="font-display text-step-2 font-bold">{cat.name}</h2>
            <Link href={`/categories/${cat.slug}`} className="shrink-0 text-sm font-semibold text-ocean-700">Voir la catégorie</Link>
          </div>
          <ProductGrid items={list!.items} />
        </section>
      ))}

      <section aria-labelledby="trust" className="rounded-panel bg-white p-5 sm:p-8">
        <h2 id="trust" className="font-display text-step-2 font-bold">Acheter en confiance</h2>
        <ul className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {assurances.map(({ icon: Icon, title, text, href }) => (
            <li key={title} className="flex gap-3">
              <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ocean-50 text-ocean-700"><Icon /></span>
              <div>
                <p className="font-display font-semibold">{title}</p>
                <p className="mt-1 text-sm text-ink-soft">{text}{href && <> <Link href={href} className="font-semibold text-ocean-700">Lire les règles</Link></>}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {stores.length > 0 && (
        <section aria-labelledby="stores">
          <h2 id="stores" className="mb-5 font-display text-step-2 font-bold">Les vendeurs</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stores.map((s) => (
              <li key={s.slug}>
                <Link href={`/vendeurs/${s.slug}`} className="block rounded-panel border border-line bg-white p-4 no-underline hover:border-ocean-400">
                  <p className="font-display font-semibold text-ink">{s.name}</p>
                  <p className="text-sm text-ink-mute">{s.city} · {s.productCount} produit{s.productCount > 1 ? "s" : ""}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="guides">
        <div className="mb-5 flex items-end justify-between gap-4">
          <h2 id="guides" className="font-display text-step-2 font-bold">Guides d'achat</h2>
          <Link href="/guides" className="shrink-0 text-sm font-semibold text-ocean-700">Tous les guides</Link>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {GUIDES.map((g) => (
            <li key={g.slug}>
              <Link href={`/guides/${g.slug}`} className="block h-full rounded-panel border border-line bg-white p-5 no-underline hover:border-ocean-400">
                <p className="font-display text-step-1 font-semibold text-ink">{g.title}</p>
                <p className="mt-1 text-sm text-ink-soft">{g.description}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
