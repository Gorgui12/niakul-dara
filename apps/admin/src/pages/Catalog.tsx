import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge, Card, SelectField, TextField, formatMoney, useApi } from "@nakul/ui";
import type { Moderation } from "@nakul/api-client";
import { Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { MODERATION } from "../lib/labels.js";

const LIMIT = 20;
export function Catalog() {
  const api = useApi();
  const u = useUrlState(["q", "statut", "categorie", "boutique", "incomplet", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "catalog", u.get("q"), u.get("statut"), u.get("categorie"), u.get("boutique"), u.get("incomplet"), offset], queryFn: () => api.admin.catalog({ q: u.get("q"), moderation: u.get("statut"), category: u.get("categorie"), storeId: u.get("boutique"), incomplete: u.get("incomplet") ? "1" : undefined, limit: LIMIT, offset }) });
  return (
    <Page title="Catalogue" actions={<Link className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline" to="/moderation"><Deco icon={ICONS.Stamp} size={15} />File de modération</Link>}>
      <Card className="p-4">
        <form className="grid gap-3 md:grid-cols-4" role="search" aria-label="Filtrer le catalogue" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Recherche (titre, boutique)" defaultValue={u.get("q")} onChange={(e) => u.set({ q: e.target.value })} />
          <SelectField label="Modération" value={u.get("statut")} onChange={(e) => u.set({ statut: e.target.value })}>
            <option value="">Tous</option>{(Object.keys(MODERATION) as Moderation[]).map((s) => <option key={s} value={s}>{MODERATION[s].label}{q.data ? ` (${q.data.counts[s]})` : ""}</option>)}
          </SelectField>
          <SelectField label="Catégorie" value={u.get("categorie")} onChange={(e) => u.set({ categorie: e.target.value })}>
            <option value="">Toutes</option>{q.data?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </SelectField>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={!!u.get("incomplet")} onChange={(e) => u.set({ incomplet: e.target.checked ? "1" : "" })} /> Fiches incomplètes seulement</label>
        </form>
        {u.get("boutique") && <p className="mt-2 text-xs text-ink-mute">Filtré sur une boutique. <button className="inline-flex items-center gap-1 underline" onClick={() => u.set({ boutique: "" })}><Deco icon={ICONS.X} size={13} />Retirer ce filtre</button></p>}
      </Card>
      <QueryBoundary q={q} title="Catalogue">{(d) => d.items.length === 0 ? <EmptyState title="Aucun produit">Aucun produit ne correspond à ces critères.</EmptyState> : (
        <>
          <ul className="space-y-3">
            {d.items.map((p) => (
              <li key={p.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <p className="font-semibold"><Link className="underline" to={`/catalogue/${p.id}`}>{p.title}</Link></p>
                  <p className="text-xs text-ink-mute">{p.storeName} · {p.category} · <span className="tabular">{formatMoney(p.priceMinor, p.currency)}</span> · stock {p.available} · modifié {dateTime(p.updatedAt)}</p>
                  {p.moderationNote && <p className="mt-1 text-xs text-ink-soft">Motif : {p.moderationNote}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={MODERATION[p.moderation].tone}>{MODERATION[p.moderation].label}</Badge>
                  {!p.published && <Badge>Brouillon</Badge>}
                  {p.incomplete && <Badge tone="info">Fiche incomplète</Badge>}
                  {p.live && <Badge tone="success">En ligne</Badge>}
                </div>
              </Card></li>
            ))}
          </ul>
          <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
        </>
      )}</QueryBoundary>
    </Page>
  );
}
