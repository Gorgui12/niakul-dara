import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { JsonLd } from "@/lib/jsonld";
import { absoluteUrl, SITE_NAME } from "@/lib/site";
import { getCategories } from "@/lib/api";
import { GUIDES, getGuide } from "@/content/guides";

type Props = { params: { slug: string } };
const fr = (d: string) => new Date(d).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "Africa/Dakar" });
const anchor = (h: string) => h.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const revalidate = 3600;
export function generateStaticParams() { return GUIDES.map((g) => ({ slug: g.slug })); }

export function generateMetadata({ params }: Props): Metadata {
  const g = getGuide(params.slug);
  if (!g) return { title: "Guide introuvable", robots: { index: false, follow: false } };
  return {
    title: g.title,
    description: g.description,
    alternates: { canonical: `/guides/${g.slug}` },
    openGraph: { type: "article", title: g.title, description: g.description, url: `/guides/${g.slug}`, publishedTime: g.published, modifiedTime: g.updated, images: [{ url: "/opengraph-image", alt: SITE_NAME, width: 1200, height: 630 }] },
  };
}

export default async function GuidePage({ params }: Props) {
  const g = getGuide(params.slug);
  if (!g) notFound();
  // Liens vers les catégories qui EXISTENT réellement dans le catalogue (aucun lien mort, aucune ancre inventée).
  const cats = (await getCategories().catch(() => null))?.filter((c) => g.categorySlugs.includes(c.slug)) ?? [];
  return (
    <article className="mx-auto max-w-3xl">
      <Breadcrumbs items={[{ name: "Guides", path: "/guides" }, { name: g.title, path: `/guides/${g.slug}` }]} />
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "Article", headline: g.title, description: g.description,
        datePublished: g.published, dateModified: g.updated, inLanguage: "fr-SN", mainEntityOfPage: absoluteUrl(`/guides/${g.slug}`),
        author: { "@type": "Organization", name: SITE_NAME }, publisher: { "@type": "Organization", name: SITE_NAME },
      }} />
      <h1 className="font-display text-step-3 font-extrabold text-ocean-900">{g.title}</h1>
      <p className="mb-6 mt-2 text-sm text-ink-mute">Rédaction ÑAKUL DARA · publié le {fr(g.published)}{g.updated !== g.published && <> · mis à jour le {fr(g.updated)}</>}</p>
      {g.sections.length > 2 && (
        <nav aria-label="Sommaire" className="mb-8 rounded-panel border border-line bg-white p-4">
          <p className="mb-2 font-display font-semibold">Dans ce guide</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm">{g.sections.map((s) => <li key={s.heading}><a className="font-semibold text-ocean-700" href={`#${anchor(s.heading)}`}>{s.heading}</a></li>)}</ol>
        </nav>
      )}
      <div className="max-w-prose space-y-8">
        {g.sections.map((s) => (
          <section key={s.heading} id={anchor(s.heading)}>
            <h2 className="mb-3 font-display text-step-1 font-bold">{s.heading}</h2>
            {s.paragraphs.map((p) => <p key={p} className="mb-3 text-ink-soft">{p}</p>)}
            {s.list && <ul className="list-disc space-y-1 pl-5 text-ink-soft">{s.list.map((i) => <li key={i}>{i}</li>)}</ul>}
          </section>
        ))}
      </div>
      {cats.length > 0 && (
        <aside className="mt-10 rounded-panel bg-ocean-50 p-5">
          <p className="font-display font-semibold">Voir les produits</p>
          <ul className="mt-2 space-y-1">{cats.map((c) => <li key={c.slug}><Link className="font-semibold text-ocean-700" href={`/categories/${c.slug}`}>{c.name} ({c.count} produit{c.count > 1 ? "s" : ""})</Link></li>)}</ul>
        </aside>
      )}
      {GUIDES.length > 1 && (
        <aside className="mt-8" aria-label="Autres guides">
          <p className="mb-2 font-display font-semibold">Autres guides</p>
          <ul className="space-y-1">{GUIDES.filter((x) => x.slug !== g.slug).map((x) => <li key={x.slug}><Link className="font-semibold text-ocean-700" href={`/guides/${x.slug}`}>{x.title}</Link></li>)}</ul>
        </aside>
      )}
    </article>
  );
}
