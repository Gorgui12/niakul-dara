"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useApi } from "@nakul/ui";
import type { Suggestions } from "@nakul/api-client";
import { track } from "@/lib/analytics";
import { IconSearch } from "@/ui";

const DEBOUNCE_MS = 250;

/**
 * Recherche avec suggestions. Les suggestions viennent de l'API (produits et catégories qui existent), avec attente de saisie
 * (250 ms), annulation des requêtes périmées (react-query + clé de requête) et navigation au clavier (modèle ARIA « combobox »).
 */
export function SearchBox({ initial = "", autoFocus = false, onDone }: { initial?: string; autoFocus?: boolean; onDone?: () => void }) {
  const api = useApi();
  const router = useRouter();
  const listId = useId();
  const [value, setValue] = useState(initial);
  const [debounced, setDebounced] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLFormElement>(null);

  useEffect(() => { const t = setTimeout(() => setDebounced(value.trim()), DEBOUNCE_MS); return () => clearTimeout(t); }, [value]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const sugg = useQuery<Suggestions>({
    queryKey: ["suggest", debounced],
    queryFn: () => api.suggest(debounced),
    enabled: open && debounced.length >= 2,
    staleTime: 60_000,
    retry: false,
  });

  type Option = { href: string; label: string; hint: string };
  const options: Option[] = debounced.length >= 2 && sugg.data
    ? [
        ...sugg.data.categories.map((c) => ({ href: `/categories/${c.slug}`, label: c.name, hint: "Catégorie" })),
        ...sugg.data.products.map((p) => ({ href: `/produits/${p.slug}`, label: p.title, hint: p.category })),
      ]
    : [];
  const showList = open && debounced.length >= 2 && (sugg.isFetching || options.length > 0 || sugg.isSuccess);

  const go = (href: string) => { setOpen(false); onDone?.(); router.push(href); };
  const submit = () => {
    const q = value.trim();
    if (!q) return;
    track("search", { search_term: q });
    go(`/recherche?q=${encodeURIComponent(q)}`);
  };

  return (
    <form
      ref={box}
      role="search"
      action="/recherche"
      method="get"
      onSubmit={(e) => { e.preventDefault(); if (active >= 0 && options[active]) go(options[active]!.href); else submit(); }}
      className="relative w-full"
    >
      <label htmlFor={`${listId}-in`} className="sr-only">Rechercher un produit ou une catégorie</label>
      <IconSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-mute" />
      <input
        id={`${listId}-in`}
        name="q"
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        enterKeyHint="search"
        value={value}
        placeholder="Rechercher un produit, une marque, une catégorie…"
        onChange={(e) => { setValue(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, options.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
          else if (e.key === "Escape") { setOpen(false); setActive(-1); }
        }}
        className="min-h-11 w-full rounded-ctl border border-line-strong bg-white py-2 pl-10 pr-3 text-base placeholder:text-ink-mute focus:border-ocean-600 focus:outline-none focus:ring-2 focus:ring-ocean-200 sm:text-sm"
      />
      <ul id={listId} role="listbox" hidden={!showList} className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-ctl border border-line bg-white py-1 shadow-pop">
        {options.map((o, i) => (
          <li key={o.href} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); go(o.href); }} onMouseEnter={() => setActive(i)} className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm ${i === active ? "bg-ocean-50" : ""}`}>
            <span className="font-medium">{o.label}</span>
            <span className="text-xs text-ink-mute">{o.hint}</span>
          </li>
        ))}
        {sugg.isSuccess && options.length === 0 && <li role="presentation" className="px-3 py-3 text-sm text-ink-mute">Aucune suggestion. Appuyez sur Entrée pour lancer la recherche.</li>}
        {sugg.isFetching && options.length === 0 && <li role="presentation" className="px-3 py-3 text-sm text-ink-mute">Recherche…</li>}
        {sugg.isError && <li role="presentation" className="px-3 py-3 text-sm text-ink-mute">Suggestions indisponibles. Entrée lance quand même la recherche.</li>}
      </ul>
    </form>
  );
}
