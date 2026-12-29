import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, SelectField, STATE_LABEL, TextField, formatMoney, paymentInfo, stateTone, useApi } from "@nakul/ui";
import type { ParcelState } from "@nakul/api-client";
import { Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";

const LIMIT = 20;
const PAYMENTS = ["INITIATED", "PENDING", "SUCCEEDED", "FAILED", "EXPIRED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"];
const STATES: ParcelState[] = ["PAID", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "PICKUP_ASSIGNED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED", "RETURN_TO_SELLER", "RETURN_REQUESTED", "REFUND_PENDING", "REFUNDED", "REJECTED", "COMPLETED", "CANCELLED"];

export function Orders() {
  const api = useApi();
  const u = useUrlState(["q", "etat", "paiement", "probleme", "boutique", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({
    queryKey: ["admin", "orders", u.get("q"), u.get("etat"), u.get("paiement"), u.get("probleme"), u.get("boutique"), offset],
    queryFn: () => api.admin.orders({ q: u.get("q"), state: u.get("etat"), payment: u.get("paiement"), problem: u.get("probleme") ? "1" : undefined, storeId: u.get("boutique"), limit: LIMIT, offset }),
    refetchInterval: 30_000,
  });
  return (
    <Page title="Commandes" actions={<Button variant="secondary" onClick={() => void q.refetch()} loading={q.isFetching}><Deco icon={ICONS.RefreshCw} size={16} />Actualiser</Button>}>
      <Card className="p-4">
        <form className="grid gap-3 md:grid-cols-4" role="search" aria-label="Filtrer les commandes" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Recherche (référence, colis, boutique)" defaultValue={u.get("q")} onChange={(e) => u.set({ q: e.target.value })} />
          <SelectField label="Statut d'un colis" value={u.get("etat")} onChange={(e) => u.set({ etat: e.target.value })}><option value="">Tous</option>{STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}</SelectField>
          <SelectField label="Statut du paiement" value={u.get("paiement")} onChange={(e) => u.set({ paiement: e.target.value })}><option value="">Tous</option>{PAYMENTS.map((s) => <option key={s} value={s}>{paymentInfo(s).label}</option>)}</SelectField>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={!!u.get("probleme")} onChange={(e) => u.set({ probleme: e.target.checked ? "1" : "" })} /> Avec un problème constaté</label>
        </form>
      </Card>
      <QueryBoundary q={q} title="Commandes">{(d) => d.items.length === 0 ? <EmptyState title="Aucune commande">Aucune commande ne correspond à ces critères.</EmptyState> : (
        <>
          <p className="text-xs text-ink-mute">Données du {dateTime(d.generatedAt)}. Paiement et statut logistique sont deux informations distinctes.</p>
          <ul className="space-y-3">
            {d.items.map((o) => (
              <li key={o.id}><Card className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex flex-wrap items-center gap-1.5 font-semibold"><Deco icon={ICONS.ShoppingBag} size={15} className="text-brand-600" /><Link className="underline" to={`/commandes/${o.id}`}>{o.id}</Link> <span className="text-sm font-normal text-ink-mute">· {dateTime(o.createdAt)} · {o.buyer ?? "client masqué"}</span></p>
                  <span className="tabular font-semibold">{formatMoney(o.totalMinor, o.currency)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={paymentInfo(o.paymentStatus).tone}>Paiement : {paymentInfo(o.paymentStatus).label}</Badge>
                  {o.parcels.map((p) => <Badge key={p.id} tone={stateTone(p.state)}>{STATE_LABEL[p.state]}</Badge>)}
                  <span className="text-xs text-ink-mute">{o.stores.map((s) => s.name).join(", ")} · mise à jour {dateTime(o.updatedAt)}</span>
                </div>
                {o.problems.length > 0 && <ul className="list-disc pl-5 text-sm text-red-800">{o.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
              </Card></li>
            ))}
          </ul>
          <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
        </>
      )}</QueryBoundary>
    </Page>
  );
}
