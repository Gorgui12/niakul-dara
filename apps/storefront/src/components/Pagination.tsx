import Link from "next/link";

/** Pagination par liens (crawlables, sans JavaScript). `href(n)` construit l'URL canonique de la page n. */
export function Pagination({ page, pages, href }: { page: number; pages: number; href: (n: number) => string }) {
  if (pages <= 1) return null;
  const cls = "inline-flex min-h-11 items-center rounded-ctl border border-line-strong bg-white px-4 text-sm font-semibold text-ocean-800 no-underline hover:border-ocean-500";
  const off = "inline-flex min-h-11 items-center rounded-ctl border border-line px-4 text-sm font-semibold text-ink-mute/60";
  return (
    <nav className="mt-10 flex items-center justify-center gap-4" aria-label="Pagination">
      {page > 1 ? <Link href={href(page - 1)} rel="prev" className={cls}>Précédent</Link> : <span className={off} aria-disabled="true">Précédent</span>}
      <span className="text-sm text-ink-mute">Page {page} sur {pages}</span>
      {page < pages ? <Link href={href(page + 1)} rel="next" className={cls}>Suivant</Link> : <span className={off} aria-disabled="true">Suivant</span>}
    </nav>
  );
}
