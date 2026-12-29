import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, STATE_LABEL, stateTone, useApi } from "@nakul/ui";
import { Kpi, Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime, duration } from "../lib/fmt.js";

const LIMIT = 20;
const VIEWS: Array<[string, string]> = [["", "Tous"], ["retards", "Retards"], ["preparation", "En préparation"], ["ready", "Prêts"], ["transit", "En cours d'expédition"], ["incidents", "Échecs de livraison"], ["returns", "Retours"]];
export function Logistics() {
  const api = useApi();
  const u = useUrlState(["filtre", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "logistics", u.get("filtre"), offset], queryFn: () => api.admin.logistics({ filter: u.get("filtre"), limit: LIMIT, offset }), refetchInterval: 30_000 });
  return (
    <Page title="Logistique">
      <Alert tone="info">Suivi des colis tel qu'enregistré par la plateforme. Aucun transporteur réel n'est intégré : pas de numéro de suivi ni d'étiquette (voir <Link className="underline" to="/bientot">fonctions à venir</Link>). Les seuils de retard sont des valeurs techniques à valider par le métier.</Alert>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Vue">{VIEWS.map(([k, label]) => <Button key={k} variant={u.get("filtre") === k ? "primary" : "secondary"} aria-pressed={u.get("filtre") === k} onClick={() => u.set({ filtre: k })}><Deco icon={k === "retards" ? ICONS.Timer : k === "preparation" ? ICONS.PackageSearch : k === "ready" ? ICONS.PackageCheck : k === "transit" ? ICONS.Truck : k === "incidents" ? ICONS.AlertTriangle : k === "returns" ? ICONS.RotateCcw : ICONS.LayoutGrid} size={16} />{label}{q.data && k ? ` (${q.data.counts[k] ?? 0})` : ""}</Button>)}</div>
      <QueryBoundary q={q} title="Logistique">{(d) => (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi label="En préparation" value={d.counts["preparation"] ?? 0} /><Kpi label="Prêts" value={d.counts["ready"] ?? 0} /><Kpi label="En cours" value={d.counts["transit"] ?? 0} />
            <Kpi label="Retards" value={d.counts["retards"] ?? 0} /><Kpi label="Échecs" value={d.counts["incidents"] ?? 0} /><Kpi label="Retours" value={d.counts["returns"] ?? 0} />
          </div>
          <p className="text-xs text-ink-mute">Données du {dateTime(d.generatedAt)}. Retraits en point relais : non géré.</p>
          {d.items.length === 0 ? <EmptyState title="Aucun colis">Aucun colis dans cette vue.</EmptyState> : (
            <>
              <ul className="space-y-3">
                {d.items.map((p) => (
                  <li key={p.id}><Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                    <div><p className="font-semibold">{p.id} · <Link className="underline" to={`/commandes/${p.orderId}`}>{p.orderId}</Link></p><p className="text-xs text-ink-mute">{p.store} · dans cet état depuis {duration(p.ageMs)}{p.thresholdMs ? ` (seuil ${duration(p.thresholdMs)})` : ""}</p></div>
                    <div className="flex items-center gap-2"><Badge tone={stateTone(p.state)}>{STATE_LABEL[p.state]}</Badge>{p.delayed && <Badge tone="danger">En retard</Badge>}</div>
                  </Card></li>
                ))}
              </ul>
              <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
            </>
          )}
        </>
      )}</QueryBoundary>
    </Page>
  );
}
