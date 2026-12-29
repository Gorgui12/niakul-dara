"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useApi, useLogout, useMe } from "@nakul/ui";
import type { Category } from "@nakul/api-client";
import { useCart } from "@/cart";
import { useFavorites } from "@/favorites";
import { paletteFor } from "@/lib/market-palette";
import { Drawer, IconCart, IconHeart, IconMenu, IconUser, cx } from "@/ui";
import { Marquee } from "./Marquee";
import { SearchBox } from "./SearchBox";

const info: Array<[string, string]> = [["Livraison", "/livraison"], ["Retours et remboursements", "/retours-remboursements"], ["Guides d'achat", "/guides"], ["Centre d'aide", "/aide"], ["FAQ", "/faq"], ["Contact", "/contact"]];

const ticker = [
  { text: "Livraison suivie dans la région de Dakar", cls: "bg-ocean-700 text-white" },
  { text: "Paiement confirmé par le prestataire", cls: "bg-bougain text-white" },
  { text: "Boutiques validées par l'équipe", cls: "bg-teranga text-ink" },
  { text: "Prix en francs CFA", cls: "bg-baobab text-white" },
  { text: "Rétractation et retours encadrés", cls: "bg-lagoon text-white" },
  { text: "Téléphones · Mode · Maison · Épicerie", cls: "bg-corail text-white" },
];

export function Header({ initialCategories }: { initialCategories: Category[] }) {
  const api = useApi();
  const router = useRouter();
  const { count } = useCart();
  const fav = useFavorites();
  const me = useMe();
  const logout = useLogout();
  const [menu, setMenu] = useState(false);
  // Les catégories viennent du rendu serveur ; si la liste est vide (API indisponible lors du rendu), le navigateur la relit.
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api.categories(), initialData: initialCategories.length ? initialCategories : undefined, staleTime: 60_000 });
  const categories = cats.data ?? [];
  const icon = "relative grid h-11 min-w-11 place-items-center rounded-ctl px-2 text-ink hover:bg-mist-deep";
  const badge = "absolute -right-0.5 -top-0.5 grid min-h-5 min-w-5 place-items-center rounded-full bg-ocean-600 px-1 text-[11px] font-bold leading-none text-white";
  const doLogout = () => logout.mutate(undefined, { onSuccess: () => { setMenu(false); router.push("/"); } });

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
      <Marquee label="Informations clés de la marketplace" durationSec={46} gapRem={0.85} className="bg-ocean-900 text-white" viewClassName="py-1.5 pr-12">
        {ticker.map((t, i) => (
          <Fragment key={t.text}>
            <span className={cx("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-bold", t.cls)}>{t.text}</span>
            <span aria-hidden className={cx("text-xs leading-none", i % 2 === 0 ? "text-teranga" : "text-bougain-soft2")}>◆</span>
          </Fragment>
        ))}
      </Marquee>
      <div className="container-page flex flex-wrap items-center gap-2 py-2 sm:gap-4">
        <button type="button" className={`${icon} lg:hidden`} aria-label="Ouvrir le menu" aria-haspopup="dialog" onClick={() => setMenu(true)}><IconMenu /></button>
        <Link href="/" className="inline-flex items-center gap-2 font-display text-xl font-extrabold tracking-tight text-ocean-800 no-underline sm:text-2xl lg:order-1" aria-label="ÑAKUL DARA, accueil">
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teranga shadow-sm sm:h-10 sm:w-10">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden focusable="false">
              <circle cx="12" cy="12" r="9" fill="#0d1b3e" />
              <polygon points="12,5 18,12 12,19 6,12" fill="#f2b01e" />
              <polygon points="12,8.5 15.2,12 12,15.5 8.8,12" fill="#be185d" />
            </svg>
          </span>
          <span>ÑAKUL <span className="text-bougain">DARA</span></span>
        </Link>
        <nav className="ml-auto flex items-center gap-0.5 lg:order-3" aria-label="Compte et panier">
          {me.data ? (
            <>
              <Link href="/compte" className="hidden px-3 text-sm font-semibold text-ink-soft no-underline hover:text-ocean-700 lg:block">Mon compte</Link>
              <button type="button" onClick={doLogout} className="hidden px-3 text-sm font-semibold text-ink-soft hover:text-ocean-700 lg:block">Déconnexion</button>
            </>
          ) : (
            <Link href="/connexion" className="hidden items-center gap-2 px-3 text-sm font-semibold text-ink-soft no-underline hover:text-ocean-700 lg:flex"><IconUser />Connexion</Link>
          )}
          <Link href={me.data ? "/compte" : "/connexion"} className={`${icon} lg:hidden`} aria-label={me.data ? "Mon compte" : "Connexion"}><IconUser /></Link>
          <Link href="/favoris" rel="nofollow" className={icon} aria-label={`Favoris, ${fav.ids.length}`}><IconHeart />{fav.ids.length > 0 && <span className={badge} aria-hidden>{fav.ids.length}</span>}</Link>
          <Link href="/panier" rel="nofollow" className={icon} aria-label={`Panier, ${count} article${count > 1 ? "s" : ""}`}>
            <IconCart />{count > 0 && <span data-testid="cart-count" className={badge} aria-hidden>{count}</span>}
          </Link>
        </nav>
        <div className="order-last w-full lg:order-2 lg:mx-2 lg:w-auto lg:flex-1"><SearchBox /></div>
      </div>

      <nav aria-label="Catégories" className="hidden border-t border-line lg:block">
        <ul className="container-page scroll-x items-center py-1.5 text-sm font-semibold">
          <li><Link href="/categories" className="rounded-ctl px-3 py-1.5 text-ink-soft no-underline hover:bg-mist-deep">Toutes les catégories</Link></li>
          {categories.map((c) => <li key={c.slug}><Link href={`/categories/${c.slug}`} className="inline-flex items-center gap-2 whitespace-nowrap rounded-ctl px-3 py-1.5 text-ink-soft no-underline hover:bg-teranga-light hover:text-ink"><span aria-hidden className={cx("h-2 w-2 shrink-0 rounded-full", paletteFor(c.icon, c.slug).dotClass)} />{c.name}</Link></li>)}
          <li className="ml-auto"><Link href="/aide" className="whitespace-nowrap rounded-ctl px-3 py-1.5 text-ocean-700 no-underline hover:bg-ocean-50">Centre d'aide</Link></li>
          <li><Link href="/guides" className="whitespace-nowrap rounded-ctl px-3 py-1.5 text-ocean-700 no-underline hover:bg-ocean-50">Guides d'achat</Link></li>
        </ul>
      </nav>

      <Drawer open={menu} onClose={() => setMenu(false)} title="Menu">
        <nav aria-label="Menu principal" className="space-y-6">
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-mute">Catégories</p>
            <ul className="space-y-1">
              <li><Link href="/categories" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 font-semibold no-underline hover:bg-mist-deep">Toutes les catégories</Link></li>
              {categories.map((c) => <li key={c.slug}><Link href={`/categories/${c.slug}`} onClick={() => setMenu(false)} className="flex justify-between rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep"><span>{c.name}</span><span className="text-ink-mute">{c.count}</span></Link></li>)}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-mute">Aide et informations</p>
            <ul className="space-y-1">{info.map(([l, h]) => <li key={h}><Link href={h} onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">{l}</Link></li>)}</ul>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold text-ink-mute">Mon compte</p>
            {me.data ? (
              <ul className="space-y-1">
                <li><Link href="/compte" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">Mon compte</Link></li>
                <li><Link href="/commandes" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">Mes commandes</Link></li>
                <li><Link href="/support" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">Mes dossiers de support</Link></li>
                <li><button type="button" onClick={doLogout} className="block w-full rounded-ctl px-3 py-3 text-left hover:bg-mist-deep">Déconnexion</button></li>
              </ul>
            ) : (
              <ul className="space-y-1">
                <li><Link href="/connexion" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">Connexion</Link></li>
                <li><Link href="/inscription" onClick={() => setMenu(false)} className="block rounded-ctl px-3 py-3 no-underline hover:bg-mist-deep">Créer un compte</Link></li>
              </ul>
            )}
          </div>
        </nav>
      </Drawer>
    </header>
  );
}
