import Link from "next/link";
import { JsonLd } from "@/lib/jsonld";
import { breadcrumbLd } from "@/lib/seo";

/** Fil d'Ariane visible ET JSON-LD BreadcrumbList générés depuis la même liste. */
export function Breadcrumbs({ items }: { items: Array<{ name: string; path: string }> }) {
  const all = [{ name: "Accueil", path: "/" }, ...items];
  return (
    <>
      <JsonLd data={breadcrumbLd(all)} />
      <nav aria-label="Fil d'Ariane" className="mb-4 text-sm text-ink-mute">
        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {all.map((it, i) => (
            <li key={it.path} className="flex items-center gap-1.5">
              {i > 0 && <span aria-hidden="true">/</span>}
              {i === all.length - 1 ? <span aria-current="page" className="font-medium text-ink">{it.name}</span> : <Link href={it.path} className="hover:text-ocean-700">{it.name}</Link>}
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
}
