import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { getHelpArticles, getHelpHome } from "@/lib/api";
import { HELP_GROUP_LABEL } from "@/lib/support";
import type { HelpArticle, HelpGroup, HelpHome } from "@nakul/api-client";

export const metadata: Metadata = {
  title: "Centre d'aide",
  description: "Trouvez une réponse rapide ou ouvrez un dossier suivi : commandes, paiements, livraison, vendeurs et compte sur ÑAKUL DARA.",
  alternates: { canonical: "/aide" },
};

export const revalidate = 3600;

async function load(): Promise<{ home: HelpHome | null; articles: HelpArticle[] }> {
  try {
    const [home, articles] = await Promise.all([getHelpHome(), getHelpArticles()]);
    return { home, articles: articles ?? [] };
  } catch {
    return { home: null, articles: [] };
  }
}

export default async function HelpPage() {
  const { home, articles } = await load();
  const byGroup = new Map<HelpGroup, HelpArticle[]>();
  for (const a of articles) byGroup.set(a.group, [...(byGroup.get(a.group) ?? []), a]);

  return (
    <div className="mx-auto max-w-3xl">
      <Breadcrumbs items={[{ name: "Centre d'aide", path: "/aide" }]} />
      <h1 className="mb-3 font-display text-step-3 font-extrabold text-ocean-900">Centre d'aide</h1>
      <p className="mb-6 max-w-prose text-ink-soft">
        Trouvez une réponse rapide, ou ouvrez un dossier suivi : un dossier conserve l'historique de nos échanges et des décisions prises.
      </p>

      <div className="mb-8 flex flex-wrap gap-3">
        <Link href="/support" className="rounded-ctl bg-ocean-600 px-5 py-3 font-semibold text-white no-underline hover:bg-ocean-700">Ouvrir un dossier de support</Link>
        <Link href="/commandes" className="rounded-ctl border border-line-strong bg-white px-5 py-3 font-semibold text-ocean-800 no-underline hover:border-ocean-500">Mes commandes</Link>
      </div>

      {articles.length === 0 ? (
        <div role="note" className="rounded-panel border border-line bg-mist p-4 text-sm text-ink-soft">
          La base d'aide est momentanément indisponible. En attendant, consultez la{" "}
          <Link href="/faq" className="font-semibold text-ocean-700 underline">FAQ</Link> ou{" "}
          <Link href="/support" className="font-semibold text-ocean-700 underline">ouvrez un dossier</Link>.
        </div>
      ) : (
        <div className="space-y-8">
          {home && home.popular.length > 0 && (
            <section>
              <h2 className="mb-3 font-display text-step-1 font-bold text-ink">À consulter en premier</h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {home.popular.map((a) => (
                  <li key={a.slug}>
                    <Link href={`/aide/${a.slug}`} className="block rounded-panel border border-line bg-white p-4 no-underline hover:border-ocean-400">
                      <p className="font-semibold text-ink">{a.title}</p>
                      <p className="text-sm text-ink-soft">{a.summary}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {[...byGroup.entries()].map(([group, list]) => (
            <section key={group}>
              <h2 className="mb-3 font-display text-step-1 font-bold text-ink">{HELP_GROUP_LABEL[group]}</h2>
              <ul className="divide-y divide-line rounded-panel border border-line bg-white">
                {list.map((a) => (
                  <li key={a.slug}>
                    <Link href={`/aide/${a.slug}`} className="block px-4 py-3 no-underline hover:bg-mist">
                      <p className="font-semibold text-ink">{a.title}</p>
                      <p className="text-sm text-ink-soft">{a.summary}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
