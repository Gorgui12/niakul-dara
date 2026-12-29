import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type SellerAction, type SellerOrder } from "@nakul/api-client";
import { Alert, Badge, Button, Card, STATE_LABEL, TextField, formatDate, formatMoney, stateTone, useApi } from "@nakul/ui";
import { Page, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { ACTION_LABEL, FILTER_STATES, NEXT_STEP } from "../lib/orders.js";

export function EarningsLine({ o }: { o: Pick<SellerOrder, "earnings"> }) {
  const e = o.earnings;
  if (e.basis === "NONE") return null;
  return <span>Votre part : <strong className="tabular">{formatMoney(e.netMinor)}</strong> <span className="text-xs text-ink-mute">({e.basis === "RECORDED" ? "enregistrée au registre" : `estimation provisoire, commission ${((e.commissionBps ?? 0) / 100).toLocaleString("fr-FR")} %`})</span></span>;
}

/** Actions proposées = celles que le serveur déclare autorisées (`actions`). Rien n'est déduit de l'état côté client. */
export function Actions({ o, onDone }: { o: Pick<SellerOrder, "id" | "actions">; onDone?: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: (v: { a: SellerAction; reason?: string }) => api.seller.act(o.id, v.a, v.reason),
    onSuccess: () => { setRejecting(false); setReason(""); void qc.invalidateQueries({ queryKey: ["seller"] }); onDone?.(); },
    onError: () => { void qc.invalidateQueries({ queryKey: ["seller"] }); },
  });
  if (o.actions.length === 0) return null;
  const has = (a: SellerAction) => o.actions.includes(a);
  return (
    <div className="space-y-2">
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? (m.error.code === "INVALID_STATE" ? "Cette commande a déjà changé d'état : la liste a été actualisée. " : "") + m.error.message : "Action impossible"}</Alert>}
      <div className="flex flex-wrap gap-2">
        {has("accept") && <Button loading={m.isPending} onClick={() => m.mutate({ a: "accept" })}><Deco icon={ICONS.Check} size={16} />Accepter</Button>}
        {has("reject") && <Button variant="danger" disabled={m.isPending} onClick={() => setRejecting(true)}><Deco icon={ICONS.X} size={16} />Refuser</Button>}
        {has("prepare") && <Button loading={m.isPending} onClick={() => m.mutate({ a: "prepare" })}><Deco icon={ICONS.PackageSearch} size={16} />Commencer la préparation</Button>}
        {has("ready") && <Button loading={m.isPending} onClick={() => m.mutate({ a: "ready" })}><Deco icon={ICONS.PackageCheck} size={16} />Marquer prête pour collecte</Button>}
      </div>
      {rejecting && (
        <form className="max-w-md space-y-2 rounded-lg border border-red-200 bg-red-50 p-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) m.mutate({ a: "reject", reason }); }}>
          <TextField label="Motif du refus (obligatoire, visible par le support)" value={reason} onChange={(e) => setReason(e.target.value)} required />
          <p className="text-xs text-ink-soft">Action définitive : le client sera remboursé et le stock libéré.</p>
          <div className="flex gap-2"><Button variant="danger" type="submit" loading={m.isPending} disabled={!reason.trim()}><Deco icon={ICONS.XCircle} size={16} />Confirmer le refus</Button><Button variant="ghost" type="button" onClick={() => setRejecting(false)}><Deco icon={ICONS.X} size={16} />Annuler</Button></div>
        </form>
      )}
    </div>
  );
}

export { ACTION_LABEL };

export function Orders() {
  const api = useApi();
  const url = useUrlState(["etat", "q"] as const);
  const state = url.get("etat"), term = url.get("q");
  const q = useQuery({ queryKey: ["seller", "orders", state, term], queryFn: () => api.seller.orders({ state, q: term }), retry: false, refetchInterval: 15_000 });
  const filtered = !!(state || term);
  return (
    <Page title="Commandes">
      <form role="search" className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[1fr_16rem_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); url.set({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() }); }}>
        <TextField label="Rechercher (n° de colis, de commande ou produit)" name="q" defaultValue={term} key={term} />
        <div><label htmlFor="etat" className="mb-1 block text-sm font-medium text-slate-700">État</label>
          <select id="etat" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={state} onChange={(e) => url.set({ etat: e.target.value })}><option value="">Tous les états</option>{FILTER_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}</select></div>
        <Button type="submit" variant="secondary"><Deco icon={ICONS.Search} size={16} />Rechercher</Button>
      </form>
      <p className="-mt-3 text-xs text-ink-mute">La liste se rafraîchit automatiquement toutes les 15 secondes (ce n'est pas du temps réel). {q.isFetching && !q.isLoading ? "Actualisation…" : ""}</p>
      <QueryBoundary q={q} title="Commandes">
        {(list) => list.length === 0 ? (
          filtered ? <EmptyState title="Aucune commande pour ces critères"><button className="inline-flex items-center gap-1 underline" onClick={() => url.set({ etat: "", q: "" })}><Deco icon={ICONS.RotateCcw} size={14} />Effacer les filtres</button></EmptyState>
            : <EmptyState title="Aucune commande payée">Les commandes apparaissent ici une fois le paiement confirmé.</EmptyState>
        ) : (
          <ul className="space-y-4">
            {list.map((o) => {
              const next = NEXT_STEP[o.state];
              return (
                <li key={o.id}>
                  <Card className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div><Link to={`/commandes/${o.id}`} className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline"><Deco icon={ICONS.Package} size={15} />{`Colis ${o.id}`}</Link><p className="text-xs text-ink-mute">Commande {o.orderId} · {formatDate(o.createdAt)}</p></div>
                      <Badge tone={stateTone(o.state)}>{STATE_LABEL[o.state]}</Badge>
                    </div>
                    <ul className="text-sm">{o.lines.map((l) => <li key={l.productId}>{l.quantity} × {l.title}</li>)}</ul>
                    <p className="text-sm font-semibold">Montant produits : {formatMoney(o.subtotalMinor)}</p>
                    <p className="text-sm"><EarningsLine o={o} /></p>
                    {o.ship ? <p className="text-sm text-ink-soft">Livrer à : {o.ship.fullName} · {o.ship.phone} · {o.ship.line}, {o.ship.city}</p> : <p className="text-sm text-ink-mute">Coordonnées du client masquées (commande clôturée).</p>}
                    {next && <p className="rounded-lg bg-mist px-3 py-2 text-sm"><strong>{next.who === "AUCUN" ? "Aucune action" : `À faire par : ${next.who === "VENDEUR" ? "vous" : next.who === "TRANSPORTEUR" ? "le transporteur" : next.who === "CLIENT" ? "le client" : "ÑAKUL DARA"}`}.</strong> {next.text}</p>}
                    <Actions o={o} />
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </QueryBoundary>
    </Page>
  );
}
