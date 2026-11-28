"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Facets } from "@nakul/api-client";
import { track } from "@/lib/analytics";
import { SORTS, type CatalogueParams } from "@/lib/catalogue";
import { Button, Drawer, IconFilter, SelectField, TextField, cx } from "@/ui";

const fcfa = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ");

function FilterForm({ base, params, facets, activeCount, onDone }: { base: string; params: CatalogueParams; facets: Facets | undefined; activeCount: number; onDone?: () => void }) {
  const router = useRouter();
  const id = useId();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const u = new URLSearchParams();
    if (params.q) u.set("q", params.q);
    for (const k of ["sort", "minPrice", "maxPrice", "store"]) { const v = String(f.get(k) ?? "").trim(); if (v) u.set(k, v); }
    if (f.get("inStock")) u.set("inStock", "1");
    const brand = String(f.get("brand") ?? "").trim();
    if (brand) u.set("brand", brand);
    // Filtres propres à la catégorie : chaque champ `attr.<clé>` vient d'une facette fournie par le serveur.
    for (const [k, v] of f.entries()) if (k.startsWith("attr.") && String(v).trim()) u.set(k, String(v).trim());
    track("filter", { filters: [...u.keys()].filter((k) => k !== "q").join(",") });
    onDone?.();
    router.push(u.toString() ? `${base}?${u}` : base);
  };
  const reset = params.q ? `${base}?q=${encodeURIComponent(params.q)}` : base;
  return (
    <form onSubmit={submit} action={base} method="get" className="space-y-4" aria-label="Filtres et tri">
      {params.q && <input type="hidden" name="q" value={params.q} />}
      <SelectField label="Trier par" name="sort" defaultValue={params.sort ?? ""} key={`s-${params.sort}`}>
        <option value="">{params.q ? "Pertinence" : "Par défaut"}</option>
        {Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </SelectField>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-ink-soft">Prix (FCFA)</legend>
        <div className="grid grid-cols-2 gap-2">
          <TextField label="Minimum" name="minPrice" inputMode="numeric" pattern="[0-9 ]*" defaultValue={params.minPrice ?? ""} placeholder={facets?.priceMinMinor != null ? fcfa(facets.priceMinMinor) : "0"} key={`a-${params.minPrice}`} />
          <TextField label="Maximum" name="maxPrice" inputMode="numeric" pattern="[0-9 ]*" defaultValue={params.maxPrice ?? ""} placeholder={facets?.priceMaxMinor != null ? fcfa(facets.priceMaxMinor) : ""} key={`b-${params.maxPrice}`} />
        </div>
      </fieldset>
      {facets && facets.stores.length > 1 && (
        <SelectField label="Vendeur" name="store" defaultValue={params.store ?? ""} key={`v-${params.store}`}>
          <option value="">Tous les vendeurs</option>
          {facets.stores.map((s) => <option key={s.slug} value={s.slug}>{s.name} ({s.count})</option>)}
        </SelectField>
      )}
      {facets && facets.brands.length > 1 && (
        <SelectField label="Marque" name="brand" defaultValue={params.brand ?? ""} key={`m-${params.brand}`}>
          <option value="">Toutes les marques</option>
          {facets.brands.map((b) => <option key={b.name} value={b.name}>{b.name} ({b.count})</option>)}
        </SelectField>
      )}
      {facets?.attributes.map((a) => (
        <SelectField key={`${a.key}-${params.attrs[a.key] ?? ""}`} label={a.label} name={`attr.${a.key}`} defaultValue={params.attrs[a.key] ?? ""}>
          <option value="">Tous</option>
          {a.values.map((v) => <option key={v.value} value={v.value}>{v.label} ({v.count})</option>)}
        </SelectField>
      ))}
      <label htmlFor={`${id}-stock`} className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink-soft">
        <input id={`${id}-stock`} type="checkbox" name="inStock" value="1" defaultChecked={params.inStock} key={`c-${params.inStock}`} className="h-5 w-5 rounded border-line-strong accent-ocean-600" />
        Uniquement les produits disponibles
      </label>
      <div className="flex gap-2 pt-1">
        <Button type="submit" className="flex-1">Appliquer</Button>
        {activeCount > 0 && <Link href={reset} {...(onDone ? { onClick: onDone } : {})} className="inline-flex min-h-11 items-center rounded-ctl border border-line-strong px-4 text-sm font-semibold text-ink-soft no-underline hover:border-ocean-500">Réinitialiser</Link>}
      </div>
    </form>
  );
}

/** Filtres : panneau latéral sur grand écran, tiroir sur mobile. Fonctionne aussi sans JavaScript (formulaire GET). */
export function Filters({ base, params, facets, activeCount }: { base: string; params: CatalogueParams; facets: Facets | undefined; activeCount: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="lg:hidden">
        <Button variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog" className="w-full sm:w-auto"><IconFilter />Filtres et tri{activeCount > 0 && <span className="rounded-full bg-ocean-600 px-2 text-xs text-white">{activeCount}</span>}</Button>
        <Drawer open={open} onClose={() => setOpen(false)} title="Filtres et tri" side="right"><FilterForm base={base} params={params} facets={facets} activeCount={activeCount} onDone={() => setOpen(false)} /></Drawer>
      </div>
      <aside className={cx("hidden lg:block")} aria-label="Filtres"><div className="sticky top-32 rounded-panel border border-line bg-white p-4"><FilterForm base={base} params={params} facets={facets} activeCount={activeCount} /></div></aside>
    </>
  );
}
