import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, formatMoney, STATE_LABEL, useApi } from "@nakul/ui";
import type { StoreDecision } from "@nakul/api-client";
import { Kpi, Page, QueryBoundary, ReasonDialog, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime, pct } from "../lib/fmt.js";
import { DECISION_LABEL, MODERATION, STORE_STATUS } from "../lib/labels.js";

const NEEDS_REASON: StoreDecision[] = ["REJECT", "SUSPEND", "REACTIVATE", "REQUEST_INFO"];
const HINT: Record<StoreDecision, string> = {
  APPROVE: "La boutique pourra vendre et ses produits approuvés seront visibles.",
  REJECT: "L'inscription est refusée. Le vendeur verra le motif ; il ne peut pas se revalider lui-même.",
  SUSPEND: "La boutique ne peut plus vendre et ses produits disparaissent du catalogue public. Le vendeur verra le motif.",
  REACTIVATE: "La boutique redevient active et ses produits approuvés réapparaissent.",
  REQUEST_INFO: "Le dossier reste en attente ; le vendeur voit votre demande dans son espace.",
};

export function StoreDetail() {
  const { id = "" } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "seller", id], queryFn: () => api.admin.seller(id) });
  const [pending, setPending] = useState<StoreDecision | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: { d: StoreDecision; reason?: string; status: Parameters<typeof api.admin.decideSeller>[3] }) => api.admin.decideSeller(id, v.d, v.reason, v.status),
    onSuccess: (_s, v) => { setPending(null); setDone(`${DECISION_LABEL[v.d]} : enregistré.`); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  return (
    <Page title="Dossier boutique" actions={<Link className="text-sm underline" to="/boutiques">← Toutes les boutiques</Link>}>
      <QueryBoundary q={q} title="Dossier boutique">{(d) => {
        const st = STORE_STATUS[d.store.status];
        const go = (x: StoreDecision) => { m.reset(); if (NEEDS_REASON.includes(x)) setPending(x); else m.mutate({ d: x, status: d.store.status }); };
        return (
          <>
            <Card className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-xl font-bold"><Deco icon={ICONS.Store} size={20} className="text-brand-600" />{d.store.name}</h2><Badge tone={st.tone}>{st.label}</Badge></div>
              <p className="text-sm text-ink-soft">{d.store.city} · {d.owner.name} · {d.owner.email}{d.store.phone ? ` · ${d.store.phone}` : ""} · inscrite le {dateTime(d.store.createdAt)}</p>
              {d.store.address && <p className="text-sm text-ink-soft">Adresse : {d.store.address}</p>}
              {d.store.description && <p className="text-sm">{d.store.description}</p>}
              {d.store.reviewNote && <Alert tone="warning">Dernière explication transmise au vendeur : {d.store.reviewNote}</Alert>}
              {done && <Alert tone="success">{done}</Alert>}
              {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
              {d.allowedDecisions.length > 0
                ? <div className="flex flex-wrap gap-2 pt-1">{d.allowedDecisions.map((x) => <Button key={x} variant={x === "APPROVE" || x === "REACTIVATE" ? "primary" : x === "REQUEST_INFO" ? "secondary" : "danger"} loading={m.isPending && !pending} onClick={() => go(x)}><Deco icon={x === "APPROVE" ? ICONS.CheckCircle2 : x === "REACTIVATE" ? ICONS.RefreshCw : x === "REQUEST_INFO" ? ICONS.MessageSquareWarning : x === "SUSPEND" ? ICONS.Ban : ICONS.XCircle} size={16} />{DECISION_LABEL[x]}</Button>)}</div>
                : <p className="text-xs text-ink-mute">Aucune décision disponible pour votre rôle ou pour cet état.</p>}
            </Card>
            <ReasonDialog open={pending !== null} title={pending ? DECISION_LABEL[pending] : ""} intro={pending ? HINT[pending] : undefined} confirmLabel="Confirmer" danger={pending === "REJECT" || pending === "SUSPEND"} busy={m.isPending} error={m.error ? errMsg(m.error) : null}
              onCancel={() => { setPending(null); m.reset(); }} onConfirm={(reason) => pending && m.mutate({ d: pending, reason, status: d.store.status })} />
            <Section title="Indicateurs" hint="Taux vides (—) tant qu'il n'y a aucune donnée : jamais 0 % par défaut.">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Kpi label="Commandes" value={d.quality.orders} />
                <Kpi label="Taux d'acceptation" value={pct(d.quality.acceptanceRate)} />
                <Kpi label="Taux de refus" value={pct(d.quality.refusalRate)} />
                <Kpi label="Réclamations" value={d.quality.claims} note={`Taux : ${pct(d.quality.claimRate)}`} />
                <Kpi label="Incidents de livraison" value={d.quality.deliveryIncidents} />
              </div>
              {d.dues && <p className="text-sm text-ink-soft">Montants dus au vendeur (registre, ce ne sont pas des versements) : en attente {formatMoney(d.dues.pendingMinor)} · disponibles {formatMoney(d.dues.availableMinor)}.</p>}
            </Section>
            <Section title={`Produits (${d.productCount})`}>
              {d.products.length === 0 ? <p className="text-sm text-ink-mute">Aucun produit.</p> : (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {d.products.map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><Link className="underline" to={`/catalogue/${p.id}`}>{p.title}</Link><span className="flex items-center gap-2"><span className="tabular">{formatMoney(p.priceMinor)}</span><Badge tone={MODERATION[p.moderation].tone}>{MODERATION[p.moderation].label}</Badge>{!p.published && <Badge>Brouillon</Badge>}</span></li>)}
                </ul>
              )}
            </Section>
            <Section title="Commandes récentes">
              {d.recentOrders.length === 0 ? <p className="text-sm text-ink-mute">Aucune commande.</p> : (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {d.recentOrders.map((o) => <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><Link className="underline" to={`/commandes/${o.orderId}`}>{o.orderId}</Link><span>{dateTime(o.at)} · {STATE_LABEL[o.state]} · <span className="tabular">{formatMoney(o.subtotalMinor)}</span></span></li>)}
                </ul>
              )}
            </Section>
            <Section title="Réclamations">
              {d.claims.length === 0 ? <p className="text-sm text-ink-mute">Aucune réclamation.</p> : <ul className="space-y-1 text-sm">{d.claims.map((c) => <li key={c.id}>{dateTime(c.createdAt)} · {c.reason}</li>)}</ul>}
            </Section>
            <Section title="Historique des décisions administratives">
              {d.decisions.length === 0 ? <p className="text-sm text-ink-mute">Aucune décision enregistrée.</p> : (
                <ol className="space-y-2">{d.decisions.map((e) => <li key={e.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm"><p className="font-medium">{DECISION_LABEL[e.kind]} <span className="font-normal text-ink-mute">· {STORE_STATUS[e.from].label} → {STORE_STATUS[e.to].label}</span></p><p className="text-xs text-ink-mute">{dateTime(e.at)} par {e.actorName}</p>{e.reason && <p className="mt-1">Motif : {e.reason}</p>}</li>)}</ol>
              )}
            </Section>
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
