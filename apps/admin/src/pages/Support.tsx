import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, formatDate, SelectField, useApi } from "@nakul/ui";
import { Kpi, Page, QueryBoundary, useUrlState } from "../components/ui.js";
import { Deco, ICONS, iconForText } from "../components/icons.js";
import { TICKET_PRIORITY, TICKET_TYPE } from "../lib/labels.js";

const GROUPS: Array<[string, string]> = [["", "Tous les motifs"], ["ORDER", "Commandes"], ["PAYMENT", "Paiements"], ["DELIVERY", "Livraison"], ["SELLER", "Vendeurs"], ["ACCOUNT", "Compte"]];
const PRIORITIES: Array<[string, string]> = [["", "Toutes priorités"], ["URGENT", "Urgente"], ["HIGH", "Haute"], ["NORMAL", "Normale"], ["LOW", "Basse"]];

const minutes = (ms: number | null) => (ms === null ? "—" : `${Math.round(ms / 60_000)} min`);

export function Support() {
  const api = useApi();
  const nav = useNavigate();
  const u = useUrlState(["priority", "group"]);
  const priority = u.get("priority");
  const group = u.get("group");
  const stats = useQuery({ queryKey: ["admin", "support", "stats"], queryFn: () => api.admin.support.stats(), refetchInterval: 30_000 });
  const queue = useQuery({
    queryKey: ["admin", "support", "queue", priority, group],
    queryFn: () => api.admin.support.queue({ ...(priority ? { priority } : {}), ...(group ? { group } : {}) }),
    refetchInterval: 30_000,
  });

  return (
    <Page title="Support">
      <Alert tone="info">
        File de travail du support : dossiers ouverts, priorité et échéances réelles. Les décisions financières sont prises et validées séparément de leur exécution.
        {" "}<Link className="inline-flex items-center gap-1 underline" to="/support/articles"><Deco icon={ICONS.BookOpen} size={14} />Base d'aide (articles publiés)</Link>.
      </Alert>

      <QueryBoundary q={stats} title="Support">
        {(s) => (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Dossiers ouverts" value={s.open} strong />
            <Kpi label="En attente de nos équipes" value={s.awaitingStaff} />
            <Kpi label="Non attribués" value={s.unassigned} />
            <Kpi label="Dossiers sensibles" value={s.sensitive} note="Accès restreint" />
            <Kpi label="Délai 1ʳᵉ réponse dépassé" value={s.firstResponseBreached} />
            <Kpi label="Délai résolution dépassé" value={s.resolutionBreached} />
            <Kpi label="Médiane 1ʳᵉ réponse" value={minutes(s.medianFirstResponseMs)} note={s.medianFirstResponseMs === null ? "Aucun échantillon" : `${s.open} ouverts`} />
            <Kpi label="Mis à jour" value={new Date(s.generatedAt).toLocaleTimeString("fr-FR")} />
          </div>
        )}
      </QueryBoundary>

      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Motif" value={group} onChange={(e) => u.set({ group: e.target.value })}>
          {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
        <SelectField label="Priorité" value={priority} onChange={(e) => u.set({ priority: e.target.value })}>
          {PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
      </div>

      <QueryBoundary q={queue} title="File de travail">
        {(list) => list.length === 0 ? <Card><p className="text-sm text-ink-soft">Aucun dossier ne correspond à ces filtres.</p></Card> : (
          <ul className="space-y-3">
            {list.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => nav(`/support/${t.id}`)} className="block w-full rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-brand-400">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold"><Deco icon={iconForText(t.subject, ICONS.LifeBuoy)} size={16} className="shrink-0 text-brand-600" />{t.subject}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      {t.sensitive && <Badge tone="danger">Sensible</Badge>}
                      <Badge tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].label}</Badge>
                      <Badge tone={t.resolutionBreached ? "danger" : "neutral"}>{t.statusLabel}</Badge>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-mute">
                    {TICKET_TYPE[t.type]} · {t.categoryLabel}
                    {t.storeName ? ` · ${t.storeName}` : ""}
                    {t.orderId ? ` · commande ${t.orderId}` : ""}
                    {t.assigneeName ? ` · ${t.assigneeName}` : " · non attribué"}
                  </p>
                  <p className="mt-1 text-xs text-ink-mute">Ouvert le {formatDate(t.createdAt)}{t.lastPublicMessageAt ? ` · dernier message ${formatDate(t.lastPublicMessageAt)}` : ""}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>
    </Page>
  );
}
