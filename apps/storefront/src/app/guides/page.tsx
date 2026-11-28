import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { GUIDES } from "@/content/guides";

export const metadata: Metadata = {
  title: "Guides d'achat",
  description: "Conseils pratiques pour bien choisir vos produits avant de commander : téléphones, vêtements, maison et plus.",
  alternates: { canonical: "/guides" },
};

export default function GuidesPage() {
  return (
    <div>
      <Breadcrumbs items={[{ name: "Guides", path: "/guides" }]} />
      <h1 className="mb-2 font-display text-step-2 font-bold">Guides d'achat</h1>
      <p className="mb-6 max-w-prose text-ink-soft">Des conseils concrets pour choisir et commander sans mauvaise surprise.</p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {GUIDES.map((g) => (
          <li key={g.slug}><Link href={`/guides/${g.slug}`} className="block h-full rounded-panel border border-line bg-white p-5 no-underline hover:border-ocean-400"><p className="font-display text-step-1 font-semibold text-ink">{g.title}</p><p className="mt-1 text-sm text-ink-soft">{g.description}</p><p className="mt-3 text-xs text-ink-mute">Mis à jour le {new Date(g.updated).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "Africa/Dakar" })}</p></Link></li>
        ))}
      </ul>
    </div>
  );
}
