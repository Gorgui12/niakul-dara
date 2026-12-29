import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { ButtonLink, EmptyState, IconReturn, IconShield, IconStore, IconTruck, ProductVisual, cx } from "@/ui";
import { CategoryArt, DakarScene, WaxStrip } from "@/components/MarketArt";
import { Marquee } from "@/components/Marquee";
import { HeroShowcase } from "@/components/HeroShowcase";
import { ProductGrid } from "@/components/ProductCard";
import { ProductRail } from "@/components/ProductRail";
import { getCategories, getFeed, getProducts, getStore } from "@/lib/api";
import { PALETTES, monogram, paletteFor, summarizeCatalog, type PaletteKey } from "@/lib/market-palette";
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
  { icon: IconStore, title: "Vendeurs validés", text: "Chaque boutique est examinée par l'équipe ÑAKUL DARA avant que ses produits n'apparaissent.", tone: PALETTES.teranga.softChipClass, bg: PALETTES.teranga.softBgHex },
  { icon: IconShield, title: "Paiement vérifié", text: "Une commande n'est traitée qu'une fois le paiement confirmé par le prestataire. Pas de paiement à la livraison pour l'instant.", tone: PALETTES.baobab.softChipClass, bg: PALETTES.baobab.softBgHex },
  { icon: IconTruck, title: "Suivi de commande", text: "Chaque colis a son état dans votre compte, de la préparation à la remise.", tone: PALETTES.ocean.softChipClass, bg: PALETTES.ocean.softBgHex },
  { icon: IconReturn, title: "Retours encadrés", text: "Rétractation et demande de retour : les règles sont écrites avant l'achat.", href: "/retours-remboursements", tone: PALETTES.bougain.softChipClass, bg: PALETTES.bougain.softBgHex },
];

const ENGAGEMENT_BAND: Array<{ text: string; key: PaletteKey }> = [
  { text: "Teranga", key: "teranga" },
  { text: "Boutiques validées", key: "baobab" },
  { text: "Paiement en ligne vérifié", key: "bougain" },
  { text: "Livraison suivie à Dakar", key: "lagoon" },
  { text: "Prix affichés en FCFA", key: "corail" },
  { text: "Retours encadrés", key: "ocean" },
];

export default async function Home() {
  const [recent, lowPriced, cats, feed] = await Promise.all([
    getProducts({ limit: 12, sort: "new" }),
    getProducts({ limit: 10, sort: "price_asc" }),
    getCategories(),
    getFeed(),
  ]);
  const items = recent?.items ?? [];
  const cheap = lowPriced?.items ?? [];
  const roots = (cats ?? []).filter((c) => c.parentId === null);
  const aisles = (await Promise.all(roots.filter((c) => c.count >= 2).sort((a, b) => b.count - a.count).slice(0, 3).map(async (c) => ({ cat: c, list: await getProducts({ category: c.slug, limit: 4, sort: "new" }) })))).filter((x) => x.list && x.list.items.length > 0);
  const stores = (await Promise.all((feed?.stores ?? []).slice(0, 6).map((s) => getStore(s.slug)))).filter((s) => s !== null);
  const { brands, cities, minPrice } = summarizeCatalog([...cheap, ...items], stores);
  const totalCount = recent?.total ?? items.length;

  const infoBand = [
    ...ENGAGEMENT_BAND.map((b) => ({ text: b.text, key: b.key })),
    ...brands.slice(0, 4).map((b, i) => ({ text: b, key: (["teranga", "bougain", "baobab", "lagoon"] as PaletteKey[])[i % 4]! })),
    ...cities.slice(0, 2).map((c, i) => ({ text: `Boutiques à ${c}`, key: (i === 0 ? "corail" : "teranga") as PaletteKey })),
  ];

  return (
    <div className="w-full max-w-full">
      {/* 1. HERO Teranga + skyline Dakar */}
      <div className="bleed -mt-6 overflow-hidden bg-ocean-900 text-white sm:-mt-10">
        <div className="wax-grid-dark relative">
          <section className="container-page relative grid items-center gap-8 pb-6 pt-8 sm:pt-12 lg:grid-cols-[1.1fr_1fr] lg:gap-10">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-teranga px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-ink">
                <span className="h-2 w-2 rounded-full bg-bougain" aria-hidden /> Teranga · La marketplace à Dakar
              </p>
              <h1 className="mt-5 font-display text-step-3 font-extrabold leading-[1.08] text-white">
                Tout ce qu’il vous faut, au rythme de <span className="text-teranga">Dakar</span>.
              </h1>
              <p className="mt-4 max-w-xl text-step-1 text-ocean-100">
                Téléphones, wax, maison, karité, électroménager… Comparez les produits de vendeurs validés de la région, commandez en ligne et suivez chaque colis.
              </p>

              <form action="/recherche" method="get" role="search" className="mt-6 flex max-w-xl flex-col gap-2 rounded-2xl bg-white p-2 shadow-pop sm:flex-row sm:items-center sm:gap-2 sm:rounded-full sm:p-1.5">
                <label htmlFor="home-q" className="sr-only">Rechercher un produit</label>
                <input id="home-q" name="q" type="search" maxLength={100} placeholder="Rechercher un produit, une marque, une catégorie…" className="min-h-11 w-full flex-1 rounded-xl bg-white px-4 text-base text-ink placeholder:text-ink-mute focus:outline-none sm:rounded-full" />
                <button type="submit" className="min-h-11 shrink-0 rounded-xl bg-teranga px-6 font-display font-bold text-ink hover:bg-teranga-light sm:rounded-full">Rechercher</button>
              </form>

              {roots.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="mr-1 text-xs font-extrabold uppercase tracking-wider text-teranga">Rayons populaires</span>
                  {roots.slice(0, 4).map((c) => (
                    <Link key={c.slug} href={`/categories/${c.slug}`} className="rounded-full border border-white/25 bg-[#1a2b5e] px-3 py-1 text-xs font-semibold text-white no-underline hover:bg-teranga hover:text-ink">{c.name}</Link>
                  ))}
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link href="/categories" className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-5 font-semibold text-ocean-900 no-underline hover:bg-teranga-light">Explorer tous les rayons</Link>
                <Link href="/recherche?sort=new" className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-teranga px-5 font-semibold text-teranga no-underline hover:bg-teranga hover:text-ink">Voir les nouveautés</Link>
              </div>

              {minPrice !== null && (
                <p className="mt-4 text-sm font-semibold text-ocean-100">{totalCount} produit{totalCount > 1 ? "s" : ""} en ligne · à partir de {fcfa(minPrice)}</p>
              )}
            </div>

            <div className="float-slow">
              <HeroShowcase products={items} categories={roots} />
            </div>
          </section>
          <div className="container-page relative" aria-hidden>
            <DakarScene className="mx-auto -mb-1 max-h-28 sm:max-h-36 lg:max-h-40" />
          </div>
        </div>
        <div className="wax-border" aria-hidden />

        {/* Double ruban d'infos : rayons en or, engagements en bougainvillier, sens opposés */}
        <Marquee label="Rayons et familles en défilé" direction="left" durationSec={42} gapRem={1} className="bg-teranga text-ink" viewClassName="py-2.5">
          {roots.map((c) => (
            <Fragment key={c.slug}>
              <span className="whitespace-nowrap font-display text-sm font-extrabold uppercase tracking-wide text-ink">{c.name}</span>
              <span aria-hidden className="text-sm text-bougain">✦</span>
            </Fragment>
          ))}
          {cities.map((c) => (
            <Fragment key={`city-${c}`}>
              <span className="whitespace-nowrap font-display text-sm font-extrabold uppercase tracking-wide text-ink">Boutiques à {c}</span>
              <span aria-hidden className="text-sm text-bougain">✦</span>
            </Fragment>
          ))}
        </Marquee>
        <Marquee label="Engagements et marques du catalogue" direction="right" durationSec={48} gapRem={1} className="bg-bougain text-white" viewClassName="py-2">
          {[...brands.map((b) => `Marque ${b}`), "Paiement en ligne confirmé par le prestataire", "Suivi de colis dans votre compte", "Livraison dans la région de Dakar", "Prix en FCFA sans faux prix barré"].map((t) => (
            <Fragment key={t}>
              <span className="whitespace-nowrap font-display text-xs font-bold uppercase tracking-wider text-white sm:text-sm">{t}</span>
              <span aria-hidden className="text-teranga">◆</span>
            </Fragment>
          ))}
        </Marquee>
      </div>

      {/* 2. RAYONS — mosaïque illustrée */}
      {roots.length > 0 && (
        <section aria-labelledby="cats" className="pt-12 sm:pt-16">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className={cx("inline-block rounded-full px-3 py-1 text-xs font-bold", PALETTES.bougain.softChipClass)}>Toutes les familles réunies</span>
              <h2 id="cats" className="mt-2 font-display text-step-2 font-extrabold text-ink">Parcourir par catégorie</h2>
            </div>
            <Link href="/categories" className="shrink-0 rounded-full bg-ocean-50 px-4 py-2 text-sm font-semibold text-ocean-700 no-underline hover:bg-ocean-100">Tout voir</Link>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {roots.map((c) => {
              const pal = paletteFor(c.icon, c.slug);
              return (
                <li key={c.slug} className="min-w-0">
                  <Link href={`/categories/${c.slug}`} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-white no-underline shadow-sm transition duration-base hover:-translate-y-1 hover:shadow-pop">
                    <div className="overflow-hidden">
                      <CategoryArt icon={c.icon} seed={c.slug} className="aspect-[16/11] transition-transform duration-300 group-hover:scale-[1.04]" />
                    </div>
                    <div className="flex flex-1 flex-col items-start justify-between gap-2.5 p-3 sm:p-3.5">
                      <h3 className="font-display text-sm font-bold leading-snug text-ink group-hover:text-ocean-700 sm:text-base">{c.name}</h3>
                      <p className={cx("m-0 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", pal.softChipClass)}>{c.count} produit{c.count > 1 ? "s" : ""}</p>
                    </div>
                    <span aria-hidden className="block h-1.5 w-full" style={{ backgroundColor: pal.hex }} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 3. NOUVEAUTÉS — rail interactif sur fond bazin */}
      <section aria-labelledby="prods" className="bleed mt-12 border-y border-[#f3e5c3] bg-bazin py-10 sm:mt-16 sm:py-12">
        <div className="wax-grid-light">
          <div className="container-page">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className={cx("inline-block rounded-full px-3 py-1 text-xs font-bold", PALETTES.teranga.chipClass)}>Fraîchement publiés</span>
                <h2 id="prods" className="mt-2 font-display text-step-2 font-extrabold text-ink">Nouveautés sur la place</h2>
              </div>
              <Link href="/recherche?sort=new" className="shrink-0 text-sm font-bold text-ocean-700 hover:underline">Voir plus</Link>
            </div>
            {items.length === 0 ? (
              <EmptyState title="Aucun produit pour le moment" action={<ButtonLink href="/guides" variant="secondary">Lire les guides</ButtonLink>}>Les vendeurs n'ont pas encore publié de produits.</EmptyState>
            ) : (
              <ProductRail items={items.slice(0, 10)} label="Nouveautés sur la place" />
            )}
          </div>
        </div>
      </section>

      {/* 4. BANDE DE PUCES COLORÉES — petits pavés d'info aux fonds vifs qui défilent */}
      <div className="bleed bg-ocean-900 text-white">
        <div className="wax-border-gold" aria-hidden />
        <Marquee label="Couleurs et engagements de la place" direction="right" durationSec={54} gapRem={0.9} className="bg-ocean-900 py-4 text-white" viewClassName="py-1">
          {infoBand.map((b, i) => {
            const pal = PALETTES[b.key];
            return (
              <Fragment key={`${b.text}-${i}`}>
                <span className={cx("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-4 py-1.5 font-display text-sm font-extrabold tracking-wide", pal.chipClass)}>{b.text}</span>
                <span aria-hidden className="h-2.5 w-2.5 rotate-45 bg-teranga" />
              </Fragment>
            );
          })}
        </Marquee>
      </div>

      {/* 5. RAYONS PHARES — sections teintées de couleurs pastel */}
      <div className="space-y-12 pt-12 sm:space-y-16 sm:pt-16">
        {aisles.map(({ cat, list }) => {
          const pal = paletteFor(cat.icon, cat.slug);
          return (
            <section key={cat.slug} aria-labelledby={`aisle-${cat.slug}`} className={cx("rounded-[28px] border p-4 sm:p-6 lg:p-8", pal.panelClass)}>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 sm:gap-4">
                  <span aria-hidden className="hidden h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-white/60 shadow-sm sm:block">
                    <CategoryArt icon={cat.icon} seed={cat.slug} className="h-full w-full" />
                  </span>
                  <div>
                    <p className={cx("m-0 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold", pal.softChipClass)}>{cat.count} produit{cat.count > 1 ? "s" : ""} en ligne</p>
                    <h2 id={`aisle-${cat.slug}`} className="mt-1 font-display text-step-2 font-extrabold text-ink">{cat.name}</h2>
                  </div>
                </div>
                <Link href={`/categories/${cat.slug}`} className={cx("shrink-0 rounded-full px-4 py-2 text-sm font-bold no-underline hover:underline", pal.chipClass)}>Explorer {cat.name}</Link>
              </div>
              <ProductGrid items={list!.items} />
            </section>
          );
        })}
      </div>

      {/* 6. PETITS PRIX — vrai tri prix croissant, rail interactif sur fond corail doux */}
      {cheap.length > 0 && (
        <section aria-labelledby="petits-prix" className="bleed mt-12 border-y border-[#fed7aa] bg-[#fff7ed] py-10 sm:mt-16 sm:py-12">
          <div className="container-page">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className={cx("inline-block rounded-full px-3 py-1 text-xs font-bold", PALETTES.corail.chipClass)}>Tri prix croissant</span>
                <h2 id="petits-prix" className="mt-2 font-display text-step-2 font-extrabold text-ink">Les petits prix du moment</h2>
                <p className="mt-1 text-sm font-medium text-ink-soft">Triés par prix croissant, sans faux prix barré ni promotion inventée.</p>
              </div>
              <Link href="/recherche?sort=price_asc" className="shrink-0 text-sm font-bold text-corail hover:underline">Tout trier par prix</Link>
            </div>
            <ProductRail items={cheap} label="Les petits prix du moment" />
          </div>
        </section>
      )}

      {/* 7. BOUTIQUES — section indigo profond aux cartes vivantes */}
      {stores.length > 0 && (
        <section aria-labelledby="stores" className="bleed mt-12 bg-ocean-900 py-10 text-white sm:mt-16 sm:py-14">
          <div className="container-page">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className={cx("inline-block rounded-full px-3 py-1 text-xs font-bold", PALETTES.teranga.chipClass)}>Boutiques validées</span>
                <h2 id="stores" className="mt-2 font-display text-step-2 font-extrabold text-white">Les vendeurs de la place</h2>
              </div>
              <Link href="/categories" className="shrink-0 text-sm font-bold text-teranga hover:underline">Explorer par famille</Link>
            </div>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {stores.map((s, i) => {
                const pal = PALETTES[(["teranga", "bougain", "lagoon", "corail", "baobab"] as PaletteKey[])[i % 5]!];
                return (
                  <li key={s.slug}>
                    <Link href={`/vendeurs/${s.slug}`} className="group flex h-full flex-col rounded-2xl border border-white/15 bg-[#16265c] p-4 no-underline transition duration-base hover:-translate-y-1 hover:border-teranga">
                      <div className="flex items-center justify-between gap-2">
                        <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display text-lg font-extrabold", pal.chipClass)}>{monogram(s.name)}</span>
                        <span className="rounded-full bg-ocean-700 px-2.5 py-0.5 text-xs font-bold text-white">{s.city}</span>
                      </div>
                      <p className="mt-3 font-display text-base font-bold text-white group-hover:text-teranga">{s.name}</p>
                      <p className="text-xs font-medium text-ocean-100">{s.productCount} produit{s.productCount > 1 ? "s" : ""}</p>
                      {s.products.length > 0 && (
                        <div className="mt-3 flex gap-2">
                          {s.products.slice(0, 3).map((mp) => (
                            <div key={mp.id} className="w-1/3 min-w-0"><ProductVisual title={mp.title} icon={mp.categoryIcon} imageUrl={mp.images?.[0]?.url ?? null} className="!rounded-lg" /></div>
                          ))}
                        </div>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {/* 8. CONFIANCE */}
      <section aria-labelledby="trust" className="pt-12 sm:pt-16">
        <div className="rounded-[28px] border border-line bg-white p-5 shadow-sm sm:p-8">
          <h2 id="trust" className="font-display text-step-2 font-extrabold text-ink">Acheter en confiance</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {assurances.map(({ icon: Icon, title, text, href, tone, bg }) => (
              <li key={title} className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: bg }}>
                <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white", tone)}><Icon /></span>
                <div>
                  <h3 className="font-display font-bold text-ink">{title}</h3>
                  <p className="mt-1 text-sm text-ink-soft">{text}{href && <> <Link href={href} className="font-bold text-ocean-800 underline">Lire les règles</Link></>}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 9. GUIDES */}
      <section aria-labelledby="guides" className="py-12 sm:py-16">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className={cx("inline-block rounded-full px-3 py-1 text-xs font-bold", PALETTES.lagoon.softChipClass)}>Bien choisir avant d'acheter</span>
            <h2 id="guides" className="mt-2 font-display text-step-2 font-extrabold text-ink">Guides d'achat</h2>
          </div>
          <Link href="/guides" className="shrink-0 text-sm font-bold text-ocean-700 hover:underline">Tous les guides</Link>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {GUIDES.map((g) => {
            const icon = g.slug.includes("smartphone") ? "device" : g.slug.includes("taille") ? "shirt" : g.slug.includes("piece") ? "book" : "home";
            return (
              <li key={g.slug}>
                <Link href={`/guides/${g.slug}`} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-white no-underline shadow-sm transition duration-base hover:-translate-y-1 hover:shadow-pop">
                  <WaxStrip className="h-3" />
                  <CategoryArt icon={icon} seed={g.slug} className="aspect-[16/7]" />
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="font-display text-step-1 font-bold text-ink group-hover:text-ocean-700">{g.title}</h3>
                    <p className="mt-1.5 flex-1 text-sm text-ink-soft">{g.description}</p>
                    <span className="mt-3 text-xs font-bold uppercase tracking-wide text-ocean-700">Lire le guide →</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
