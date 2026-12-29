import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, SelectField, TextField, useApi } from "@nakul/ui";
import type { StoreStatus } from "@nakul/api-client";
import { Page, Pager, QueryBoundary, errMsg, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime, pct } from "../lib/fmt.js";
import { STORE_STATUS } from "../lib/labels.js";
import { useCan } from "../lib/perm.js";

const LIMIT = 20;
export function Stores() {
  const api = useApi();
  const qc = useQueryClient();
  const can = useCan();
  const u = useUrlState(["q", "statut", "tri", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "sellers", u.get("q"), u.get("statut"), u.get("tri"), offset], queryFn: () => api.admin.sellers({ q: u.get("q"), status: u.get("statut"), sort: u.get("tri"), limit: LIMIT, offset }) });
  const approve = useMutation({ mutationFn: (v: { id: string; status: StoreStatus }) => api.admin.decideSeller(v.id, "APPROVE", undefined, v.status), onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }) });
  return (
    <Page title="Boutiques">
      <Card className="p-4">
        <form className="grid gap-3 md:grid-cols-4" role="search" aria-label="Filtrer les boutiques" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Recherche (nom, ville, e-mail)" defaultValue={u.get("q")} onChange={(e) => u.set({ q: e.target.value })} />
          <SelectField label="Statut" value={u.get("statut")} onChange={(e) => u.set({ statut: e.target.value })}>
            <option value="">Tous</option>{(Object.keys(STORE_STATUS) as StoreStatus[]).map((s) => <option key={s} value={s}>{STORE_STATUS[s].label}{q.data ? ` (${q.data.counts[s]})` : ""}</option>)}
          </SelectField>
          <SelectField label="Tri" value={u.get("tri")} onChange={(e) => u.set({ tri: e.target.value })}>
            <option value="">Plus récentes</option><option value="oldest">Plus anciennes</option><option value="name">Nom</option><option value="orders">Nombre de commandes</option>
          </SelectField>
        </form>
      </Card>
      <QueryBoundary q={q} title="Boutiques">{(d) => (
        <>
          {approve.error && <Alert tone="danger">{errMsg(approve.error)}</Alert>}
          {d.items.length === 0 ? <EmptyState title="Aucune boutique" >Aucune boutique ne correspond à ces critères.</EmptyState> : (
            <ul className="space-y-3">
              {d.items.map((s) => (
                <li key={s.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="font-semibold"><Link className="underline" to={`/boutiques/${s.id}`}>{s.name}</Link></p>
                    <p className="text-xs text-ink-mute">{s.city} · {s.ownerName} · {s.ownerEmail} · inscrite le {dateTime(s.createdAt)}</p>
                    <p className="mt-1 text-xs text-ink-soft">{s.products} produit(s){s.pendingProducts ? ` dont ${s.pendingProducts} à modérer` : ""} · {s.orders} commande(s) · acceptation {pct(s.acceptanceRate)} · réclamations {s.claims} · incidents {s.deliveryIncidents}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={STORE_STATUS[s.status].tone}>{STORE_STATUS[s.status].label}</Badge>
                    {s.status === "PENDING" && can("sellers.decide") && <Button onClick={() => approve.mutate({ id: s.id, status: s.status })} loading={approve.isPending}><Deco icon={ICONS.CheckCircle2} size={16} />Valider</Button>}
                    <Link className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 underline" to={`/boutiques/${s.id}`}><Deco icon={ICONS.FileText} size={14} />Dossier</Link>
                  </div>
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
