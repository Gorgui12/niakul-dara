import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, EmptyState, ErrorState, Loading, useApi } from "@nakul/ui";
import type { FailureReason, LogisticsMission, MissionState } from "@nakul/api-client";
import {
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock3,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  Search,
  ShieldAlert,
  Siren,
  Timer,
  TrendingUp,
} from "lucide-react";
import { ACTOR_LABEL, FAILURE_REASON, INCIDENT_KIND, MISSION_STATE, MISSION_TYPE_LABEL, missionEventLabel, PRIORITY_LABEL } from "../lib/labels.js";
import {
  computeMissionStats,
  dakarDayKey,
  formatDateTime,
  formatDuration,
  formatRelativeDay,
  formatTime,
  isClosedMission,
  missionActivityAt,
  sortMissionsForDriver,
} from "../lib/mission-utils.js";
import { navigationLinks } from "../lib/geo.js";
import { cx, Modal } from "../lib/ui.js";
import { useDriverMissionDetail, ParcelsList } from "./MissionPanels.js";
import type { VehicleType } from "@nakul/api-client";

type MissionFilter = "ALL" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELLED";
type PeriodFilter = "ALL" | "TODAY" | "WEEK";
type IncidentFilter = "ALL" | "OPEN" | "RESOLVED";

const FILTER_LABEL: Record<MissionFilter, string> = {
  ALL: "Toutes",
  ACTIVE: "En cours",
  COMPLETED: "Livrées",
  FAILED: "Échouées",
  CANCELLED: "Annulées",
};

function isToday(ms: number): boolean {
  return dakarDayKey(ms) === dakarDayKey(Date.now());
}

export function ActivityView({ missions, vehicle, online }: { missions: LogisticsMission[]; vehicle: VehicleType; online: boolean }) {
  const api = useApi();
  const [view, setView] = useState<"missions" | "incidents">("missions");
  const [filter, setFilter] = useState<MissionFilter>("ALL");
  const [period, setPeriod] = useState<PeriodFilter>("ALL");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<LogisticsMission | null>(null);
  const [incFilter, setIncFilter] = useState<IncidentFilter>("ALL");

  const stats = useMemo(() => computeMissionStats(missions), [missions]);
  const sorted = useMemo(() => sortMissionsForDriver(missions), [missions]);

  const filteredMissions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const weekAgo = Date.now() - 7 * 86_400_000;
    return sorted.filter((m) => {
      if (filter === "ACTIVE" && isClosedMission(m)) return false;
      if (filter === "COMPLETED" && m.state !== "COMPLETED") return false;
      if (filter === "FAILED" && m.state !== "FAILED") return false;
      if (filter === "CANCELLED" && m.state !== "CANCELLED") return false;
      if (period === "TODAY" && !isToday(missionActivityAt(m))) return false;
      if (period === "WEEK" && missionActivityAt(m) < weekAgo) return false;
      if (q) {
        const hay = `${m.reference} ${m.zone} ${m.pickup.label} ${m.pickup.city} ${m.pickup.line} ${m.destination.label} ${m.destination.city} ${m.destination.line} ${m.destination.contactName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sorted, filter, period, search]);

  const incidentsQ = useQuery({
    queryKey: ["driver", "incidents"],
    queryFn: () => api.driver.incidents(),
    enabled: view === "incidents",
    retry: false,
    refetchInterval: view === "incidents" ? 30_000 : false,
  });

  const filteredIncidents = useMemo(() => {
    const list = incidentsQ.data ?? [];
    const sortedInc = [...list].sort((a, b) => b.at - a.at);
    if (incFilter === "ALL") return sortedInc;
    return sortedInc.filter((i) => i.status === incFilter);
  }, [incidentsQ.data, incFilter]);

  const openCount = useMemo(() => (incidentsQ.data ?? []).filter((i) => i.status === "OPEN").length, [incidentsQ.data]);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-brand-700">Historique & suivi</p>
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">Mon activité</h1>
        <p className="mt-1 text-sm text-ink-mute">Retrouvez vos courses passées, leurs preuves et l'état de vos signalements.</p>
      </div>

      <section aria-label="Statistiques de l'activité" className="space-y-2.5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><PackageCheck size={19} aria-hidden="true" /></span>
            <p className="mt-3 text-3xl font-extrabold tabular text-ink">{stats.completed}</p>
            <p className="text-xs font-semibold text-ink-soft">Missions livrées</p>
            <p className="mt-0.5 text-[11px] text-ink-mute">{stats.completedToday} aujourd'hui</p>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Package size={19} aria-hidden="true" /></span>
            <p className="mt-3 text-3xl font-extrabold tabular text-ink">{stats.parcelsDelivered}</p>
            <p className="text-xs font-semibold text-ink-soft">Colis remis</p>
            <p className="mt-0.5 text-[11px] text-ink-mute">Sur les missions livrées</p>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-800"><TrendingUp size={19} aria-hidden="true" /></span>
            <p className="mt-3 text-3xl font-extrabold tabular text-ink">{stats.successRate !== null ? `${stats.successRate} %` : "—"}</p>
            <p className="text-xs font-semibold text-ink-soft">Taux de réussite</p>
            <p className="mt-0.5 text-[11px] text-ink-mute">{stats.failed} échec(s) final(aux)</p>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-800"><Timer size={19} aria-hidden="true" /></span>
            <p className="mt-3 text-3xl font-extrabold tabular text-ink">{stats.averageDurationMs !== null ? formatDuration(stats.averageDurationMs) : "—"}</p>
            <p className="text-xs font-semibold text-ink-soft">Durée moyenne</p>
            <p className="mt-0.5 text-[11px] text-ink-mute">De l'acceptation à la remise</p>
          </div>
        </div>
        <p className="flex items-start gap-2 px-1 text-xs leading-relaxed text-ink-mute">
          <BarChart3 size={15} className="mt-0.5 shrink-0 text-ink-mute" aria-hidden="true" />
          <span>Périmètre honnête : calculé uniquement sur les {stats.totalLoaded} mission(s) renvoyée(s) par le serveur (missions ouvertes et jusqu'à 20 dernières missions clôturées). Aucun gain financier n'est estimé ici.</span>
        </p>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-200/70 p-1.5">
        <div className="grid flex-1 grid-cols-2 gap-1.5 sm:max-w-sm">
          <button
            type="button"
            aria-pressed={view === "missions"}
            onClick={() => setView("missions")}
            className={cx("min-h-[42px] rounded-xl px-3 text-sm font-bold transition", view === "missions" ? "bg-white text-ink shadow-sm" : "text-slate-700 hover:bg-white/60")}
          >
            Missions
          </button>
          <button
            type="button"
            aria-pressed={view === "incidents"}
            onClick={() => setView("incidents")}
            className={cx("flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold transition", view === "incidents" ? "bg-white text-ink shadow-sm" : "text-slate-700 hover:bg-white/60")}
          >
            Incidents
            {view === "incidents" && openCount > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-extrabold text-red-800">{openCount}</span>}
          </button>
        </div>
      </div>

      {view === "missions" ? (
        <div className="space-y-4">
          <div className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="grid gap-3 sm:grid-cols-[1fr_13rem]">
              <div className="relative">
                <label htmlFor="activity-search" className="sr-only">Rechercher une mission</label>
                <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  id="activity-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Référence, quartier, adresse, contact…"
                  className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3 text-sm text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div>
                <label htmlFor="activity-period" className="sr-only">Filtrer par période</label>
                <select
                  id="activity-period"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-ink focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
                >
                  <option value="ALL">Toute la période</option>
                  <option value="TODAY">Aujourd'hui</option>
                  <option value="WEEK">7 derniers jours</option>
                </select>
              </div>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filtrer par statut de mission">
              {(Object.keys(FILTER_LABEL) as MissionFilter[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                  className={cx("min-h-[38px] shrink-0 rounded-full px-3.5 text-xs font-bold transition", filter === k ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200")}
                >
                  {FILTER_LABEL[k]}
                </button>
              ))}
            </div>
          </div>

          {filteredMissions.length === 0 ? (
            <EmptyState title={missions.length === 0 ? "Aucune mission pour le moment" : "Aucune mission ne correspond à ces critères"}>
              {missions.length === 0 ? "Vos courses terminées apparaîtront ici pour consultation à tout moment." : (
                <Button type="button" variant="secondary" className="mt-4" onClick={() => { setFilter("ALL"); setPeriod("ALL"); setSearch(""); }}>Réinitialiser les filtres</Button>
              )}
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {filteredMissions.map((m) => {
                const st = MISSION_STATE[m.state];
                const refDate = missionActivityAt(m);
                return (
                  <li key={m.id} className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-200 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-ink">{m.reference}</span>
                          <span className="text-xs font-medium text-ink-mute">· {MISSION_TYPE_LABEL[m.type]}</span>
                        </div>
                        <p className="mt-1 text-xs text-ink-mute">{formatRelativeDay(refDate)} · {formatTime(refDate)} · {m.parcelIds.length} colis</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {m.attempts > 0 && <Badge tone="warning">{m.attempts} tentative(s)</Badge>}
                      </div>
                    </div>

                    <div className="mt-3 grid gap-2 rounded-2xl bg-slate-50 p-3 text-xs text-ink-soft sm:grid-cols-2">
                      <p className="min-w-0 truncate"><span className="font-bold text-brand-700">Départ :</span> {m.pickup.label} ({m.pickup.city})</p>
                      <p className="min-w-0 truncate"><span className="font-bold text-emerald-800">Arrivée :</span> {m.destination.label} ({m.destination.city})</p>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="text-xs text-ink-mute">{m.state === "COMPLETED" && m.completedAt ? `Remise à ${formatTime(m.completedAt)}` : `Zone ${m.zone}`}</span>
                      <button
                        type="button"
                        onClick={() => setSelected(m)}
                        aria-label={`Consulter le détail de ${m.reference}`}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3 text-xs font-bold text-brand-700 hover:bg-brand-50"
                      >
                        Détails
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {!online && <p className="text-xs font-medium text-amber-900">Hors ligne : les incidents récents s'afficheront dès le retour de la connexion.</p>}
          <div className="flex gap-2" role="group" aria-label="Filtrer les incidents">
            {([["ALL", "Tous"], ["OPEN", "À traiter"], ["RESOLVED", "Résolus"]] as Array<[IncidentFilter, string]>).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={incFilter === k}
                onClick={() => setIncFilter(k)}
                className={cx("min-h-[38px] rounded-full px-3.5 text-xs font-bold transition", incFilter === k ? "bg-brand-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50")}
              >
                {label}
              </button>
            ))}
          </div>

          {incidentsQ.isLoading && <Loading label="Chargement de vos incidents…" />}
          {incidentsQ.isError && <ErrorState error={incidentsQ.error} onRetry={() => void incidentsQ.refetch()} />}
          {incidentsQ.isSuccess && filteredIncidents.length === 0 && (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <CheckCircle2 size={32} className="mx-auto text-emerald-600" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-ink">
                {incFilter === "OPEN" ? "Aucun incident en attente de traitement" : incFilter === "RESOLVED" ? "Aucun incident résolu dans cette liste" : "Aucun incident signalé"}
              </h2>
              <p className="mt-1 text-sm text-ink-mute">Les incidents que vous déclarez sur vos missions sont suivis ici jusqu'à leur résolution par le centre logistique.</p>
            </div>
          )}
          {incidentsQ.isSuccess && filteredIncidents.length > 0 && (
            <ul className="space-y-3">
              {filteredIncidents.map((inc) => {
                const m = missions.find((x) => x.id === inc.missionId);
                return (
                  <li key={inc.id} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className={cx("flex h-10 w-10 items-center justify-center rounded-2xl", inc.status === "OPEN" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700")}>
                          {inc.status === "OPEN" ? <Siren size={19} aria-hidden="true" /> : <CheckCircle2 size={19} aria-hidden="true" />}
                        </span>
                        <div>
                          <p className="text-sm font-bold text-ink">{INCIDENT_KIND[inc.kind]}</p>
                          <p className="text-xs text-ink-mute">{formatDateTime(inc.at)} · Mission {m?.reference ?? inc.missionId}</p>
                        </div>
                      </div>
                      <Badge tone={inc.status === "OPEN" ? "warning" : "success"}>{inc.status === "OPEN" ? "En traitement" : "Résolu"}</Badge>
                    </div>

                    {inc.reason && inc.reason !== "OTHER" && <p className="mt-3 text-xs font-semibold text-ink-soft">Motif associé : {FAILURE_REASON[inc.reason as FailureReason]}</p>}
                    {inc.parcelId && <p className="mt-1 text-xs text-ink-mute">Colis concerné (réf. interne) : {inc.parcelId}</p>}
                    <p className="mt-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm leading-relaxed text-ink">« {inc.note} »</p>

                    {inc.status === "RESOLVED" && inc.resolution && (
                      <div className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
                        <p className="font-bold">Réponse du centre logistique · {formatDateTime(inc.resolution.at)}</p>
                        <p className="mt-1 leading-relaxed">{inc.resolution.note}</p>
                      </div>
                    )}
                    {inc.status === "OPEN" && (
                      <p className="mt-2.5 text-xs text-ink-mute">L'équipe logistique examine ce signalement. Vous pouvez continuer à utiliser vos itinéraires et appeler le centre si l'urgence persiste.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <Modal
        open={selected !== null}
        title={selected ? `Mission ${selected.reference}` : "Détail de la mission"}
        subtitle={selected ? `${MISSION_TYPE_LABEL[selected.type]} · Zone ${selected.zone}` : undefined}
        size="lg"
        onClose={() => setSelected(null)}
        footer={<Button type="button" variant="secondary" onClick={() => setSelected(null)}>Fermer</Button>}
      >
        {selected && (
          <ModalBody mission={selected} vehicle={vehicle} />
        )}
      </Modal>
    </div>
  );
}

function ModalBody({ mission, vehicle }: { mission: LogisticsMission; vehicle: VehicleType }) {
  const q = useDriverMissionDetail(mission.id, mission.driverId !== null);
  const st = MISSION_STATE[mission.state as MissionState];

  const addressBlock = (title: string, loc: LogisticsMission["pickup"], tone: "pickup" | "destination") => {
    const nav = navigationLinks(loc, vehicle);
    return (
      <div className="rounded-2xl border border-slate-200 p-4">
        <p className={cx("text-xs font-bold uppercase tracking-wider", tone === "pickup" ? "text-brand-700" : "text-emerald-800")}>{title}</p>
        <p className="mt-1.5 font-bold text-ink">{loc.label}</p>
        <p className="flex items-start gap-1 text-xs text-ink-soft">
          <MapPin size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{loc.line} · {loc.city}</span>
        </p>
        <p className="mt-1 text-xs text-ink-mute">{loc.contactName} · {loc.phone}</p>
        {loc.instructions && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">{loc.instructions}</p>}
        <a href={nav.google} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
          <Navigation size={12} aria-hidden="true" />
          Ouvrir le point dans Google Maps
        </a>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        {mission.priority > 0 && <Badge tone={PRIORITY_LABEL[mission.priority].tone}>{PRIORITY_LABEL[mission.priority].label}</Badge>}
        {mission.attempts > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">{mission.attempts} tentative(s) de livraison</span>}
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-xl bg-slate-50 p-3"><p className="text-ink-mute">Créée le</p><p className="mt-1 font-bold tabular text-ink">{formatDateTime(mission.createdAt)}</p></div>
        <div className="rounded-xl bg-slate-50 p-3"><p className="text-ink-mute">Acceptée</p><p className="mt-1 font-bold tabular text-ink">{mission.acceptedAt ? formatDateTime(mission.acceptedAt) : "—"}</p></div>
        <div className="rounded-xl bg-slate-50 p-3"><p className="text-ink-mute">Collectée</p><p className="mt-1 font-bold tabular text-ink">{mission.collectedAt ? formatDateTime(mission.collectedAt) : "—"}</p></div>
        <div className="rounded-xl bg-slate-50 p-3"><p className="text-ink-mute">Clôturée</p><p className="mt-1 font-bold tabular text-ink">{mission.completedAt ? formatDateTime(mission.completedAt) : "—"}</p></div>
      </div>

        {mission.dueAt && (
        <p className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-ink-soft">
          <Clock3 size={14} aria-hidden="true" />
          Échéance prévue : {formatDateTime(mission.dueAt)}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {addressBlock("Collecte", mission.pickup, "pickup")}
        {addressBlock(mission.type === "RETURN_PICKUP" ? "Retour vendeur" : "Livraison", mission.destination, "destination")}
      </div>

      <div>
        <h3 className="mb-2.5 text-sm font-bold text-ink">Colis ({mission.parcelIds.length})</h3>
        {mission.driverId === null ? (
          <p className="rounded-xl bg-slate-50 p-3 text-xs text-ink-mute">Cette mission n'est plus affectée à votre compte : le détail nominatif des colis n'est pas accessible.</p>
        ) : q.isLoading ? (
          <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
        ) : q.data ? (
          <ParcelsList parcels={q.data.parcels} />
        ) : (
          <p className="rounded-xl bg-slate-50 p-3 text-xs text-ink-mute">Les références détaillées de colis ne sont plus accessibles pour cette mission (nombre de colis : {mission.parcelIds.length}).</p>
        )}
      </div>

      <div>
        <h3 className="mb-3 text-sm font-bold text-ink">Chronologie complète</h3>
        {mission.history.length === 0 ? (
          <p className="text-xs text-ink-mute">Aucun événement enregistré.</p>
        ) : (
          <ol className="relative ml-2 space-y-3.5 border-l-2 border-slate-100 pl-4">
            {[...mission.history].reverse().map((e, i) => (
              <li key={`${e.at}-${i}`} className="relative">
                <span className={cx("absolute -left-[23px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white", e.to === "COMPLETED" ? "bg-emerald-600" : e.to === "FAILED" ? "bg-red-600" : "bg-brand-500")} />
                <p className="text-xs font-bold text-ink">{missionEventLabel(e.event)}</p>
                <p className="text-[11px] text-ink-mute">{formatDateTime(e.at)} · {ACTOR_LABEL[e.actor] ?? e.actor}</p>
                {e.note && <p className="mt-0.5 break-words text-xs text-ink-soft">{e.note}</p>}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs text-ink-mute">
        <ShieldAlert size={15} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
        <span>Pour une remise effectuée avec code, la preuve a été vérifiée et conservée côté serveur. Le code en clair n'est jamais affiché.</span>
      </div>
    </div>
  );
}
