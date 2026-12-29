import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, SelectField, TextField, formatMoney, paymentInfo, useApi } from "@nakul/ui";
import { Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";

const LIMIT = 20;
const STATUSES = ["INITIATED", "PENDING", "SUCCEEDED", "FAILED", "EXPIRED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"];
export function Payments() {
  const api = useApi();
  const u = useUrlState(["q", "statut", "vue", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "payments", u.get("q"), u.get("statut"), u.get("vue"), offset], queryFn: () => api.admin.payments({ q: u.get("q"), status: u.get("statut"), view: u.get("vue"), limit: LIMIT, offset }), refetchInterval: 30_000 });
  return (
    <Page title="Paiements" actions={<Link className="text-sm underline" to="/finances">← Finances</Link>}>
      <Card className="p-4">
        <form className="grid gap-3 md:grid-cols-3" role="search" aria-label="Filtrer les paiements" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Recherche (paiement, commande, référence)" defaultValue={u.get("q")} onChange={(e) => u.set({ q: e.target.value })} />
          <SelectField label="Statut" value={u.get("statut")} onChange={(e) => u.set({ statut: e.target.value })}><option value="">Tous</option>{STATUSES.map((s) => <option key={s} value={s}>{paymentInfo(s).label}{q.data?.counts[s] ? ` (${q.data.counts[s]})` : ""}</option>)}</SelectField>
          <SelectField label="Vue" value={u.get("vue")} onChange={(e) => u.set({ vue: e.target.value })}><option value="">Tous les paiements</option><option value="anomalies">À rapprocher / incohérents</option></SelectField>
        </form>
      </Card>
      <QueryBoundary q={q} title="Paiements">{(d) => (
        <>
          <p className="text-xs text-ink-mute">Données du {dateTime(d.generatedAt)}. « Payé » = succès enregistré par le prestataire (webhook signé) ; jamais un message reçu par le navigateur.</p>
          {d.unlinkedAnomalies.length > 0 && <Alert tone="warning"><p className="font-semibold">Notifications sans paiement associé</p><ul className="list-disc pl-5">{d.unlinkedAnomalies.map((a) => <li key={a.id}>{a.kind} : {a.detail}</li>)}</ul></Alert>}
          {d.items.length === 0 ? <EmptyState title="Aucun paiement">Aucun paiement ne correspond à ces critères.</EmptyState> : (
            <ul className="space-y-3">
              {d.items.map((p) => (
                <li key={p.id}><Card className="space-y-1 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2"><p className="flex flex-wrap items-center gap-1.5 font-semibold"><Deco icon={ICONS.CreditCard} size={15} className="text-brand-600" />{p.id} · <Link className="underline" to={`/commandes/${p.orderId}`}>{p.orderId}</Link></p><Badge tone={paymentInfo(p.status).tone}>{paymentInfo(p.status).label}</Badge></div>
                  <p className="text-ink-soft">Attendu <span className="tabular">{formatMoney(p.amountMinor, p.currency)}</span> · capturé <span className="tabular">{p.capturedMinor === null ? "—" : formatMoney(p.capturedMinor, p.currency)}</span> · remboursé <span className="tabular">{formatMoney(p.refundedMinor, p.currency)}</span></p>
                  <p className="text-xs text-ink-mute">Fournisseur : {p.provider} · référence <code>{p.providerReference}</code>{p.orderCreatedAt ? ` · commande du ${dateTime(p.orderCreatedAt)}` : ""} · expire {dateTime(p.expiresAt)}</p>
                  {p.anomalies.map((a) => <Alert key={a.id} tone="warning">{a.kind} : {a.detail}</Alert>)}
                </Card></li>
              ))}
            </ul>
          )}
          <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
        </>
      )}</QueryBoundary>
    </Page>
  );
}
