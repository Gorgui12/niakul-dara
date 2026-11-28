import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type CatalogItem } from "@nakul/api-client";
import { Alert, Badge, Button, Card, EmptyState, TextField, formatMoney, formatDate, useApi } from "@nakul/ui";
import { Confirmed, ConfirmDialog, Page, Pager, QueryBoundary, cx, useUrlState } from "../components/ui.js";
import { download, toCsv } from "../lib/csv.js";

const LIMIT = 25;
const STATUS = [["", "Tous"], ["published", "Publiés"], ["draft", "Brouillons"], ["pending", "En modération"], ["rejected", "Rejetés"]] as const;
const STOCK = [["", "Tous les stocks"], ["out", "Ruptures"], ["low", "Stock faible"], ["ok", "En stock"]] as const;
const SORT = [["updated", "Modifiés récemment"], ["sales_desc", "Plus vendus"], ["price_asc", "Prix croissant"], ["price_desc", "Prix décroissant"], ["title", "Nom (A–Z)"], ["stock_asc", "Stock croissant"]] as const;

export function StockBadge({ available, low }: { available: number; low: number }) {
  if (available === 0) return <Badge tone="danger">Rupture</Badge>;
  if (available <= low) return <Badge tone="warning">Stock faible ({available})</Badge>;
  return <Badge tone="success">En stock ({available})</Badge>;
}

export function Visibility({ p }: { p: CatalogItem }) {
  if (p.visibility.live) return <Badge tone="success">Visible en boutique</Badge>;
  const tone = p.moderation === "REJECTED" ? "danger" : p.published ? "warning" : "neutral";
  const label = !p.published ? "Brouillon" : p.moderation === "REJECTED" ? "Rejeté" : "En modération";
  return <Badge tone={tone}>{label}</Badge>;
}

function exportAll(api: ReturnType<typeof useApi>, params: Record<string, string>, onProgress: (n: number) => void) {
  return (async () => {
    const rows: Array<Array<string | number>> = [["titre", "categorie", "prix_fcfa", "stock_physique", "stock_disponible", "reference", "seuil_alerte", "statut", "vendus", "modifie_le"]];
    for (let offset = 0; ; offset += 100) {
      const page = await api.seller.catalog({ ...params, limit: 100, offset });
      for (const p of page.items) rows.push([p.title, p.category, p.priceMinor, p.onHand, p.available, p.sku, p.lowStockAt, p.visibility.live ? "visible" : !p.published ? "brouillon" : p.moderation === "REJECTED" ? "rejeté" : "en modération", p.sold, new Date(p.updatedAt).toISOString()]);
      onProgress(Math.min(rows.length - 1, page.total));
      if (offset + 100 >= page.total) break;
    }
    download(`catalogue-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
    return rows.length - 1;
  })();
}

export function Products() {
  const api = useApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const url = useUrlState(["q", "statut", "stock", "tri", "offset"] as const);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<"publish" | "unpublish" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const offset = Math.max(0, Number(url.get("offset")) || 0);
  const params = { q: url.get("q"), status: url.get("statut"), stock: url.get("stock"), sort: url.get("tri") || "updated" };
  const q = useQuery({ queryKey: ["seller", "catalog", params, offset], queryFn: () => api.seller.catalog({ ...params, limit: LIMIT, offset }), retry: false, placeholderData: (d) => d });
  const bulk = useMutation({
    mutationFn: (a: "publish" | "unpublish") => api.seller.bulk([...selected], a),
    onSuccess: (r, a) => {
      setConfirm(null); setSelected(new Set());
      setNotice(`${r.changed} produit${r.changed > 1 ? "s" : ""} ${a === "publish" ? "publié" : "dépublié"}${r.changed > 1 ? "s" : ""}${r.unchanged ? `, ${r.unchanged} inchangé${r.unchanged > 1 ? "s" : ""}` : ""}${r.notFound ? `, ${r.notFound} introuvable${r.notFound > 1 ? "s" : ""}` : ""}.`);
      void qc.invalidateQueries({ queryKey: ["seller"] });
    },
  });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const filtered = !!(params.q || params.status || params.stock);

  return (
    <Page
      title="Produits"
      actions={<div className="flex flex-wrap gap-2">
        <Link to="/produits/import" className="rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">Importer</Link>
        <Button variant="secondary" loading={exporting !== null} onClick={() => { setExportError(null); setExporting(0); exportAll(api, { q: params.q, status: params.status, stock: params.stock, sort: params.sort }, setExporting).catch((e) => setExportError(e instanceof ApiError ? e.message : "Export impossible")).finally(() => setExporting(null)); }}>Exporter (CSV)</Button>
        <Button onClick={() => nav("/produits/nouveau")}>Nouveau produit</Button>
      </div>}
    >
      {notice && <Confirmed onClose={() => setNotice(null)}>{notice}</Confirmed>}
      {exportError && <Alert tone="danger">{exportError}</Alert>}
      {bulk.error && <Alert tone="danger">{bulk.error instanceof ApiError ? bulk.error.message : "Action impossible"}</Alert>}
      <QueryBoundary q={q} title="Produits">
        {(d) => (
          <>
            <Card className="space-y-3 p-4">
              <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrer par statut">
                {STATUS.map(([v, l]) => {
                  const n = v === "" ? d.counts.all : v === "published" ? d.counts.published : v === "draft" ? d.counts.draft : v === "pending" ? d.counts.pending : d.counts.rejected;
                  return <button key={v} aria-pressed={params.status === v} onClick={() => url.set({ statut: v })} className={cx("rounded-full border px-3 py-1 text-sm", params.status === v ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-ink-soft hover:bg-mist")}>{l} <span className="tabular opacity-80">{n}</span></button>;
                })}
              </div>
              <form role="search" className="grid gap-3 sm:grid-cols-[1fr_auto_auto]" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); url.set({ q: String(f.get("q") ?? "").trim() }); }}>
                <TextField label="Rechercher (nom, référence, catégorie)" name="q" defaultValue={params.q} key={params.q} />
                <div><label htmlFor="stk" className="mb-1 block text-sm font-medium text-slate-700">Stock</label><select id="stk" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={params.stock} onChange={(e) => url.set({ stock: e.target.value })}>{STOCK.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div><label htmlFor="srt" className="mb-1 block text-sm font-medium text-slate-700">Trier par</label><select id="srt" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={params.sort} onChange={(e) => url.set({ tri: e.target.value === "updated" ? "" : e.target.value })}>{SORT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div className="sm:col-span-3"><Button type="submit" variant="secondary">Rechercher</Button></div>
              </form>
            </Card>

            {selected.size > 0 && (
              <div role="region" aria-label="Actions groupées" className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 p-3 text-sm">
                <span className="font-semibold">{selected.size} sélectionné{selected.size > 1 ? "s" : ""}</span>
                <Button variant="secondary" onClick={() => setConfirm("publish")}>Publier</Button>
                <Button variant="secondary" onClick={() => setConfirm("unpublish")}>Mettre en brouillon</Button>
                <Button variant="ghost" onClick={() => setSelected(new Set())}>Tout désélectionner</Button>
              </div>
            )}

            {d.total === 0 ? (
              filtered
                ? <EmptyState title="Aucun produit ne correspond">Modifiez ou <button className="underline" onClick={() => url.set({ q: "", statut: "", stock: "" })}>effacez les filtres</button>.</EmptyState>
                : <EmptyState title="Aucun produit">Créez votre premier produit ou importez un fichier CSV : il sera publié après modération.<div className="mt-3 flex justify-center gap-2"><Link className="font-semibold text-brand-700 underline" to="/produits/nouveau">Nouveau produit</Link><Link className="font-semibold text-brand-700 underline" to="/produits/import">Importer</Link></div></EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Liste des produits">
                <li className="hidden grid-cols-[2rem_1fr_8rem_9rem_9rem] gap-3 bg-mist px-4 py-2 text-xs font-semibold uppercase text-ink-mute md:grid"><span /><span>Produit</span><span>Prix</span><span>Stock</span><span>Statut</span></li>
                {d.items.map((p) => (
                  <li key={p.id} className="grid grid-cols-[2rem_1fr] gap-3 px-4 py-3 md:grid-cols-[2rem_1fr_8rem_9rem_9rem] md:items-center">
                    <input type="checkbox" aria-label={`Sélectionner ${p.title}`} className="mt-1 h-5 w-5" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                    <div className="min-w-0">
                      <Link to={`/produits/${p.id}`} className="font-semibold text-brand-700 hover:underline">{p.title}</Link>
                      <p className="text-xs text-ink-mute">{p.category}{p.sku ? ` · Réf. ${p.sku}` : ""} · {p.sold} vendu{p.sold > 1 ? "s" : ""} · modifié {formatDate(p.updatedAt)}</p>
                      {!p.visibility.live && p.visibility.reasons[0] && <p className="mt-1 text-xs text-ink-soft">{p.visibility.reasons[0]}</p>}
                    </div>
                    <div className="col-start-2 text-sm md:col-start-auto tabular">{formatMoney(p.priceMinor, p.currency)}</div>
                    <div className="col-start-2 md:col-start-auto"><StockBadge available={p.available} low={p.lowStockAt} /></div>
                    <div className="col-start-2 md:col-start-auto"><Visibility p={p} /></div>
                  </li>
                ))}
              </ul>
            )}
            <Pager total={d.total} limit={LIMIT} offset={offset} onOffset={(n) => url.set({ offset: n ? String(n) : "" } as never)} />
            {exporting !== null && <p role="status" className="text-sm text-ink-mute">Export en cours… {exporting} produit{exporting > 1 ? "s" : ""} lus.</p>}
          </>
        )}
      </QueryBoundary>
      <ConfirmDialog
        open={confirm !== null} busy={bulk.isPending} onCancel={() => setConfirm(null)} onConfirm={() => confirm && bulk.mutate(confirm)}
        title={confirm === "publish" ? `Publier ${selected.size} produit(s) ?` : `Mettre ${selected.size} produit(s) en brouillon ?`}
        confirmLabel={confirm === "publish" ? "Publier" : "Mettre en brouillon"}
      >
        {confirm === "publish" ? "Les produits déjà approuvés par la modération deviennent visibles aux clients ; les autres restent en attente de validation." : "Les produits disparaissent immédiatement de la boutique. Vous pourrez les republier à tout moment."}
      </ConfirmDialog>
    </Page>
  );
}
