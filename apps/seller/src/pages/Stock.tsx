import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type StockMove, type StockRow } from "@nakul/api-client";
import { Alert, Badge, Button, Card, TextField, formatDate, useApi } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary, Section, cx, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

const KIND: Record<StockMove["kind"], string> = { INITIAL: "Stock initial", ADJUSTMENT: "Ajustement", SALE: "Vente (colis collecté)" };
const LEVEL = { out: { label: "Rupture", tone: "danger" as const }, low: { label: "Stock faible", tone: "warning" as const }, ok: { label: "OK", tone: "success" as const } };

function Adjust({ row, onDone }: { row: StockRow; onDone: (msg: string) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const [qty, setQty] = useState(String(row.onHand));
  const [reason, setReason] = useState("");
  const n = Number(qty);
  const valid = qty.trim() !== "" && Number.isInteger(n) && n >= 0 && n !== row.onHand && reason.trim().length > 0;
  const m = useMutation({
    mutationFn: () => api.seller.adjustStock(row.id, n, reason.trim()),
    onSuccess: (p) => { void qc.invalidateQueries({ queryKey: ["seller"] }); onDone(`« ${row.title} » : stock physique ${row.onHand} → ${p.onHand}. Mouvement ajouté à l'historique.`); },
  });
  return (
    <form className="mt-3 grid gap-3 rounded-lg bg-mist p-3 sm:grid-cols-[8rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (valid) m.mutate(); }} aria-label={`Ajuster ${row.title}`}>
      <TextField label="Nouveau stock physique" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} hint={`Minimum ${row.reserved} (réservé par des commandes).`} />
      <TextField label="Motif (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Réception fournisseur, casse, inventaire…" maxLength={200} />
      <div className="flex items-end gap-2"><Button type="submit" loading={m.isPending} disabled={!valid}><Deco icon={ICONS.Check} size={16} />Enregistrer</Button><Button type="button" variant="ghost" onClick={() => onDone("")}><Deco icon={ICONS.X} size={16} />Annuler</Button></div>
      {m.error && <div className="sm:col-span-3"><Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Ajustement impossible"}</Alert></div>}
    </form>
  );
}

export function Stock() {
  const api = useApi();
  const url = useUrlState(["niveau", "q"] as const);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const level = url.get("niveau"), term = url.get("q");
  const stock = useQuery({ queryKey: ["seller", "stock", level, term], queryFn: () => api.seller.stock({ level, q: term }), retry: false, placeholderData: (d) => d });
  const moves = useQuery({ queryKey: ["seller", "moves"], queryFn: () => api.seller.stockMoves({ limit: 15 }), retry: false });
  const chips: Array<[string, string, number | undefined]> = [["", "Tous", stock.data?.counts.all], ["out", "Ruptures", stock.data?.counts.out], ["low", "Stock faible", stock.data?.counts.low], ["ok", "OK", undefined]];
  return (
    <Page title="Stock">
      <Card className="text-sm text-ink-soft">
        <p><strong>Physique</strong> : unités que vous avez en main. <strong>Réservé</strong> : unités déjà commandées (paiement en cours ou commande à préparer). <strong>Disponible</strong> = physique − réservé : c'est ce que les clients peuvent acheter. Chaque ajustement est justifié et conservé dans l'historique ; il ne l'efface jamais.</p>
      </Card>
      {notice && <Confirmed onClose={() => setNotice("")}>{notice}</Confirmed>}
      <QueryBoundary q={stock} title="Stock">
        {(d) => (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrer par niveau">
                {chips.map(([v, l, n]) => <button key={v} aria-pressed={level === v} onClick={() => url.set({ niveau: v })} className={cx("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm", level === v ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-ink-soft hover:bg-mist")}><Deco icon={v === "out" ? ICONS.PackageX : v === "low" ? ICONS.PackageSearch : v === "ok" ? ICONS.CheckCircle2 : ICONS.LayoutGrid} size={14} />{l}{n !== undefined && <> <span className="tabular opacity-80">{n}</span></>}</button>)}
              </div>
              <form role="search" className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); url.set({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() }); }}>
                <TextField label="Rechercher" name="q" defaultValue={term} key={term} /><Button type="submit" variant="secondary"><Deco icon={ICONS.Search} size={16} />OK</Button>
              </form>
            </div>
            {d.items.length === 0 ? <EmptyState title={d.counts.all === 0 ? "Aucun produit" : "Aucun produit pour ce filtre"}>{d.counts.all === 0 ? <Link className="underline" to="/produits/nouveau">Créez un produit</Link> : "Changez de filtre."}</EmptyState> : (
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Stock par produit">
                <li className="hidden grid-cols-[1fr_5rem_5rem_6rem_5rem_7rem] gap-3 bg-mist px-4 py-2 text-xs font-semibold uppercase text-ink-mute md:grid"><span>Produit</span><span className="text-right">Physique</span><span className="text-right">Réservé</span><span className="text-right">Disponible</span><span className="text-right">Seuil</span><span>Niveau</span></li>
                {d.items.map((r) => (
                  <li key={r.id} className="px-4 py-3">
                    <div className="grid gap-2 md:grid-cols-[1fr_5rem_5rem_6rem_5rem_7rem] md:items-center md:gap-3">
                      <div className="min-w-0"><Link className="font-semibold text-brand-700 hover:underline" to={`/produits/${r.id}`}>{r.title}</Link>{r.sku && <span className="ml-2 text-xs text-ink-mute">Réf. {r.sku}</span>}</div>
                      <dl className="contents md:contents"><div className="tabular flex justify-between md:block md:text-right"><dt className="md:sr-only">Physique</dt><dd>{r.onHand}</dd></div>
                        <div className="tabular flex justify-between md:block md:text-right"><dt className="md:sr-only">Réservé</dt><dd>{r.reserved}</dd></div>
                        <div className="tabular flex justify-between font-semibold md:block md:text-right"><dt className="md:sr-only">Disponible</dt><dd>{r.available}</dd></div>
                        <div className="tabular flex justify-between md:block md:text-right"><dt className="md:sr-only">Seuil</dt><dd>{r.lowStockAt}</dd></div></dl>
                      <div className="flex items-center justify-between gap-2"><Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge><Button variant="secondary" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}><Deco icon={ICONS.SlidersHorizontal} size={15} />Ajuster</Button></div>
                    </div>
                    {open === r.id && <Adjust row={r} onDone={(msg) => { setOpen(null); if (msg) setNotice(msg); }} />}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </QueryBoundary>
      <Section title="Mouvements récents" hint="Les plus récents d'abord. Les ventes apparaissent quand le transporteur collecte le colis.">
        <QueryBoundary q={moves} title="Mouvements">
          {(m) => m.items.length === 0 ? <EmptyState title="Aucun mouvement">L'historique se remplit dès la création d'un produit.</EmptyState> : (
            <div role="region" tabIndex={0} aria-label="Mouvements de stock (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Mouvements de stock récents</caption>
              <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Date</th><th className="p-3">Produit</th><th className="p-3">Type</th><th className="p-3 text-right">Variation</th><th className="p-3 text-right">Stock après</th><th className="p-3">Motif</th></tr></thead>
              <tbody>{m.items.map((x) => <tr key={x.id} className="border-t border-slate-100"><td className="p-3 whitespace-nowrap">{formatDate(x.at)}</td><td className="p-3">{x.title}</td><td className="p-3">{KIND[x.kind]}</td><td className="tabular p-3 text-right font-medium">{x.delta > 0 ? "+" : "−"}{Math.abs(x.delta)}</td><td className="tabular p-3 text-right">{x.onHandAfter}</td><td className="p-3 text-ink-soft">{x.reason}</td></tr>)}</tbody></table></div>
          )}
        </QueryBoundary>
      </Section>
    </Page>
  );
}
