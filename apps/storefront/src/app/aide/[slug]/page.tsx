import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ContentPage } from "@/components/ContentPage";
import { HelpBody } from "@/components/HelpBody";
import { getHelpArticle, getHelpArticles } from "@/lib/api";

type Props = { params: { slug: string } };
export const revalidate = 3600;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const a = await getHelpArticle(params.slug).catch(() => null);
  if (!a) return { title: "Article introuvable", robots: { index: false, follow: false } };
  return { title: a.title, description: a.summary, alternates: { canonical: `/aide/${a.slug}` } };
}

export default async function HelpArticlePage({ params }: Props) {
  const article = await getHelpArticle(params.slug).catch(() => null);
  if (!article) notFound();
  const related = (await getHelpArticles(article.group).catch(() => [])) ?? [];
  return (
    <ContentPage title={article.title} path={`/aide/${article.slug}`}>
      <p className="text-lg text-ink-soft">{article.summary}</p>
      <HelpBody body={article.body} />
      <hr className="border-line" />
      <p className="text-sm">
        Sans réponse à votre question ? <Link href="/support">Ouvrez un dossier de support</Link> ou consultez le{" "}
        <Link href="/aide">centre d'aide</Link>.
      </p>
      {related.filter((a) => a.slug !== article.slug).length > 0 && (
        <section>
          <h2>Dans la même rubrique</h2>
          <ul>
            {related.filter((a) => a.slug !== article.slug).map((a) => (
              <li key={a.slug}><Link href={`/aide/${a.slug}`}>{a.title}</Link></li>
            ))}
          </ul>
        </section>
      )}
    </ContentPage>
  );
}
