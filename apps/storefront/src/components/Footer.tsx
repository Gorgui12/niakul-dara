import Link from "next/link";
import type { Category } from "@nakul/api-client";
import { CONTACT } from "@/lib/site";

const col = "space-y-2 text-sm text-ink-soft";
const a = "no-underline hover:text-ocean-700 hover:underline";

export function Footer({ categories }: { categories: Category[] }) {
  return (
    <footer className="mt-10 bg-ocean-900 text-ocean-100">
      <div className="wax-border" aria-hidden />
      <div className="container-page grid gap-8 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-1">
          <p className="font-display text-2xl font-extrabold text-white">ÑAKUL <span className="text-teranga">DARA</span></p>
          <div className="mt-3 flex flex-wrap gap-1.5" aria-hidden>
            <span className="h-2 w-8 rounded-full bg-teranga" />
            <span className="h-2 w-5 rounded-full bg-bougain-soft2" />
            <span className="h-2 w-5 rounded-full bg-lagoon-bright" />
            <span className="h-2 w-5 rounded-full bg-corail-bright" />
          </div>
          <p className="mt-2 max-w-xs text-sm text-ocean-200">Une marketplace multi-vendeurs : des produits de toutes catégories auprès de vendeurs de la région de Dakar, avec un suivi de livraison.</p>
          <p className="mt-4 text-sm">
            {CONTACT.email ? <>Écrire : <a className="font-semibold text-white" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></> : <Link href="/contact" className="font-semibold text-white">Nous contacter</Link>}
          </p>
        </div>
        <nav aria-label="Catégories">
          <p className="mb-3 text-sm font-semibold text-white">Catégories</p>
          <ul className={`${col} !text-ocean-100`}>
            {categories.length === 0 && <li><Link href="/categories" className={a}>Toutes les catégories</Link></li>}
            {categories.map((c) => <li key={c.slug}><Link href={`/categories/${c.slug}`} className={a}>{c.name}</Link></li>)}
          </ul>
        </nav>
        <nav aria-label="Aide">
          <p className="mb-3 text-sm font-semibold text-white">Aide</p>
          <ul className={`${col} !text-ocean-100`}>
            {[["Livraison", "/livraison"], ["Retours et remboursements", "/retours-remboursements"], ["Guides d'achat", "/guides"], ["Questions fréquentes", "/faq"], ["Contact", "/contact"]].map(([l, h]) => <li key={h}><Link href={h!} className={a}>{l}</Link></li>)}
          </ul>
        </nav>
        <nav aria-label="Informations">
          <p className="mb-3 text-sm font-semibold text-white">ÑAKUL DARA</p>
          <ul className={`${col} !text-ocean-100`}>
            {[["À propos", "/a-propos"], ["Mentions légales", "/mentions-legales"], ["Conditions générales de vente", "/cgv"], ["Confidentialité", "/confidentialite"]].map(([l, h]) => <li key={h}><Link href={h!} className={a}>{l}</Link></li>)}
          </ul>
        </nav>
      </div>
      <p className="border-t border-white/10 py-4 text-center text-xs text-ocean-200">© ÑAKUL DARA. Les prix sont en francs CFA (FCFA).</p>
    </footer>
  );
}
