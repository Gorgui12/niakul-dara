import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, useApi } from "@nakul/ui";
import type { LogisticsDriver, LogisticsMission } from "@nakul/api-client";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Map as MapIcon,
  Navigation,
  PackageOpen,
  ShieldQuestion,
  Siren,
} from "lucide-react";
import { MISSION_STATE, MISSION_TYPE_LABEL, PRIORITY_LABEL } from "../lib/labels.js";
import {
  dueInfo,
  formatDateTime,
  isClosedMission,
  missionHeadline,
  nextTargetKey,
  sortMissionsForDriver,
  STEP_LABELS,
  stepProgress,
} from "../lib/mission-utils.js";
import { useNow } from "../lib/hooks.js";
import { errMsg, ReasonModal } from "../lib/ui.js";
import { cx } from "../lib/ui.js";
import { applyMissionUpdate, AvailabilityControl } from "./common.js";
import { MapSkeleton } from "./common.js";
import { MissionTimeline, ParcelsCard, PickupPanel, StopCard } from "./MissionPanels.js";
import { CompleteModal, FailModal, IncidentModal } from "./MissionModals.js";

const LazyDeliveryMap = lazy(() => import("./DeliveryMap.js").then((mod) => ({ default: mod.DeliveryMap })));

function guidanceFor(mission: LogisticsMission): string {
  switch (mission.state) {
    case "ASSIGNED":
      return "Vérifiez les adresses de collecte et de livraison, le nombre de colis et les consignes avant de prendre votre décision.";
    case "ACCEPTED":
      return "Rejoignez le point de collecte. Utilisez l'appel ou l'itinéraire ci-dessous en cas de doute sur le lieu, puis confirmez votre arrivée.";
    case "AT_PICKUP":
      return "Comptez les colis devant le vendeur et vérifiez l'état des emballages avant de confirmer la collecte.";
    case "COLLECTED":
      return "Les colis sont en votre possession. Dès que vous prenez la route, démarrez la livraison pour informer le centre.";
    case "OUT_FOR_DELIVERY":
      return "Remettez le colis en main propre et demandez le code à 6 chiffres. En cas de blocage, signalez une livraison impossible plutôt que de laisser filer le délai.";
    case "COMPLETED":
      return "Preuve de remise enregistrée par le serveur. Votre fiche livreur est de nouveau disponible pour une nouvelle affectation.";
    case "FAILED":
      return MISSION_STATE.FAILED.hint;
    case "CANCELLED":
      return MISSION_STATE.CANCELLED.hint;
    default:
      return MISSION_STATE[mission.state].hint;
  }
}

function Stepper({ mission }: { mission: LogisticsMission }) {
  const progress = stepProgress(mission.state);
  return (
    <ol className="mt-5 grid grid-cols-4 gap-1" aria-label="Progression de la mission">
      {STEP_LABELS.map((label, i) => {
        const done = i < progress || mission.state === "COMPLETED";
        const current = !done && i === progress;
        return (
          <li key={label} className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex w-full items-center">
              <span className={cx("h-1 flex-1 rounded-full", i === 0 ? "bg-transparent" : i <= progress ? "bg-millet" : "bg-white/25")} />
              <span
                className={cx(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold tabular transition",
                  done ? "bg-millet text-ink" : current ? "bg-white text-brand-900 ring-4 ring-white/20" : "bg-white/15 text-blue-100 ring-1 ring-white/30",
                )}
                aria-current={current ? "step" : undefined}
              >
                {done ? <Check size={16} aria-hidden="true" /> : i + 1}
              </span>
              <span className={cx("h-1 flex-1 rounded-full", i === STEP_LABELS.length - 1 ? "bg-transparent" : i < progress ? "bg-millet" : "bg-white/25")} />
            </div>
            <span className={cx("text-[11px] font-semibold leading-tight sm:text-xs", done || current ? "text-white" : "text-blue-100")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function MissionWorkspace({
  missions,
  driver,
  online,
  onOpenMap,
  onNotice,
}: {
  missions: LogisticsMission[];
  driver: LogisticsDriver;
  online: boolean;
  onOpenMap: (missionId: string) => void;
  onNotice: (message: string) => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const now = useNow(30_000);
  const sorted = useMemo(() => sortMissionsForDriver(missions), [missions]);
  const actionable = useMemo(() => sorted.filter((m) => !isClosedMission(m)), [sorted]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [failOpen, setFailOpen] = useState(false);
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);

  useEffect(() => {
    if (selectedId && sorted.some((m) => m.id === selectedId)) return;
    const first = actionable[0] ?? sorted[0];
    setSelectedId(first ? first.id : null);
  }, [sorted, actionable, selectedId]);

  const mission = sorted.find((m) => m.id === selectedId) ?? null;

  const acceptM = useMutation({
    mutationFn: (id: string) => api.driver.accept(id),
    onSuccess: (updated) => {
      applyMissionUpdate(qc, updated);
      onNotice("Mission acceptée. Direction le point de collecte !");
    },
  });
  const arriveM = useMutation({
    mutationFn: (id: string) => api.driver.arrive(id),
    onSuccess: (updated) => {
      applyMissionUpdate(qc, updated);
      onNotice("Arrivée enregistrée. Vérifiez maintenant les colis à retirer.");
    },
  });
  const departM = useMutation({
    mutationFn: (id: string) => api.driver.depart(id),
    onSuccess: (updated) => {
      applyMissionUpdate(qc, updated);
      onNotice("Départ en livraison enregistré. Bonne route !");
    },
  });
  const rejectM = useMutation({
    mutationFn: (vars: { id: string; reason: string }) => api.driver.reject(vars.id, vars.reason),
    onSuccess: (updated) => {
      setRejectOpen(false);
      if (selectedId === updated.id) setSelectedId(null);
      applyMissionUpdate(qc, updated);
      void qc.invalidateQueries({ queryKey: ["driver"] });
      onNotice("Mission refusée. Le centre logistique a été notifié et votre disponibilité est restaurée.");
    },
  });

  useEffect(() => {
    acceptM.reset();
    arriveM.reset();
    departM.reset();
    rejectM.reset();
    setPreviewOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  if (sorted.length === 0) {
    return (
      <div className="space-y-5">
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="bg-gradient-to-br from-[#0d1b3e] to-brand-800 px-6 pb-8 pt-7 text-white">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white ring-1 ring-white/25">
              <Compass size={14} aria-hidden="true" />
              Prêt à partir
            </span>
            <h1 className="mt-4 text-2xl font-extrabold text-white sm:text-3xl">Aucune mission sur votre tableau</h1>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-blue-100">
              {driver.status === "AVAILABLE"
                ? "Vous êtes disponible. Dès qu'un colis vous est affecté par le centre logistique, il apparaîtra ici automatiquement."
                : driver.status === "UNAVAILABLE"
                  ? "Vous êtes actuellement en pause. Passez en disponibilité pour recevoir de nouvelles missions."
                  : "Votre fiche est à jour. Les nouvelles affectations du centre apparaîtront automatiquement."}
            </p>
          </div>
          <div className="border-t border-slate-100 p-5 sm:p-6">
            <AvailabilityControl driver={driver} online={online} layout="buttons" onNotice={onNotice} />
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-base font-bold text-ink">Les réflexes d'une course réussie</h2>
          <ul className="mt-4 space-y-3 text-sm text-ink-soft">
            <li className="flex items-start gap-3">
              <PackageOpen size={20} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
              <div><strong className="text-ink">À la collecte :</strong> vérifiez le nombre de colis et leur emballage avant de cocher chaque article. Un colis absent peut être signalé immédiatement.</div>
            </li>
            <li className="flex items-start gap-3">
              <Navigation size={20} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
              <div><strong className="text-ink">Sur la route :</strong> utilisez l'onglet Carte pour localiser les adresses approximatives ou ouvrez directement l'itinéraire Google Maps / Waze.</div>
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
              <div><strong className="text-ink">À la remise :</strong> exigez le code à 6 chiffres du destinataire. En cas d'incident ou de livraison impossible, signalez-le sans attendre.</div>
            </li>
          </ul>
        </section>
      </div>
    );
  }

  if (!mission) return null;

  const st = MISSION_STATE[mission.state];
  const prio = PRIORITY_LABEL[mission.priority];
  const due = dueInfo(mission, now);
  const target = nextTargetKey(mission.state);
  const closed = isClosedMission(mission);
  const hasDock = mission.state === "ASSIGNED" || mission.state === "ACCEPTED" || mission.state === "COLLECTED" || mission.state === "OUT_FOR_DELIVERY";
  const pageError = [acceptM.error, arriveM.error, departM.error].find(Boolean);

  const mapMarkers = [
    ...(mission.pickup.point ? [{ id: "pickup", position: mission.pickup.point, kind: "pickup" as const, title: `Collecte · ${mission.pickup.label}`, subtitle: mission.pickup.line }] : []),
    ...(mission.destination.point ? [{ id: "destination", position: mission.destination.point, kind: "destination" as const, title: `Destination · ${mission.destination.label}`, subtitle: mission.destination.line }] : []),
  ];

  return (
    <div className={cx("space-y-5", hasDock && "pb-4")}>
      {sorted.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Vos missions">
          {sorted.map((m) => {
            const active = m.id === mission.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(m.id)}
                className={cx(
                  "flex shrink-0 items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs font-bold transition",
                  active ? "border-brand-600 bg-brand-600 text-white shadow-sm" : "border-slate-200 bg-white text-ink hover:border-brand-300",
                )}
              >
                <span>{m.reference}</span>
                <span className={cx("rounded-full px-2 py-0.5 text-[10px] font-semibold", active ? "bg-white text-navy" : "bg-slate-100 text-slate-700")}>{MISSION_STATE[m.state].label}</span>
              </button>
            );
          })}
        </div>
      )}

      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0d1b3e] via-[#13306e] to-brand-700 p-5 text-white shadow-xl sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-white/5" aria-hidden="true" />
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-blue-100">
            <span className="rounded-lg bg-white/15 px-2.5 py-1 font-mono text-white">{mission.reference}</span>
            <span>{MISSION_TYPE_LABEL[mission.type]}</span>
            {mission.zone && <span className="text-blue-200">· {mission.zone}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={st.tone}>{st.label}</Badge>
            {mission.priority > 0 && <Badge tone={prio.tone}>{prio.label}</Badge>}
          </div>
        </div>

        <h1 className="relative mt-4 text-2xl font-extrabold leading-tight text-white sm:text-3xl">{missionHeadline(mission)}</h1>

        <div className="relative mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-blue-100">
          <span className="inline-flex items-center gap-1.5">
            <PackageOpen size={15} aria-hidden="true" />
            {mission.parcelIds.length} colis
          </span>
          {mission.dueAt && !closed && (
            <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-bold", due?.overdue ? "bg-amber-300 text-slate-950" : "bg-white/15 text-white")}>
              <Clock size={13} aria-hidden="true" />
              {due?.short}
            </span>
          )}
          {mission.attempts > 0 && mission.state === "OUT_FOR_DELIVERY" && (
            <span className="rounded-full bg-amber-300/20 px-2.5 py-1 font-bold text-amber-200 ring-1 ring-amber-200/40">Tentative {mission.attempts + 1} / 2</span>
          )}
          {mission.completedAt && closed && (
            <span className="text-blue-100">Clôturée le {formatDateTime(mission.completedAt)}</span>
          )}
        </div>

        {!closed && <Stepper mission={mission} />}

        <p className="relative mt-5 rounded-2xl bg-white/10 px-4 py-3 text-sm leading-relaxed text-white ring-1 ring-white/10">{guidanceFor(mission)}</p>
      </section>

      {pageError && (
        <Alert tone="danger">{errMsg(pageError)}</Alert>
      )}

      <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="text-xs font-semibold text-ink-soft">Repérer la mission sur la carte</span>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className="min-h-[40px] rounded-xl px-3 text-xs" onClick={() => setPreviewOpen((v) => !v)} aria-expanded={previewOpen}>
            <MapIcon size={15} aria-hidden="true" />
            {previewOpen ? "Masquer l'aperçu" : "Aperçu rapide"}
          </Button>
          <Button type="button" variant="primary" className="min-h-[40px] rounded-xl px-3 text-xs" onClick={() => onOpenMap(mission.id)}>
            Ouvrir la carte complète
            <ArrowRight size={15} aria-hidden="true" />
          </Button>
        </div>
      </section>

      {previewOpen && (
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="h-64 w-full sm:h-72">
            <Suspense fallback={<MapSkeleton />}>
              <LazyDeliveryMap markers={mapMarkers} emptyHint="Coordonnées GPS exactes non renseignées pour ces adresses. La carte complète permet de localiser les adresses à la demande." />
            </Suspense>
          </div>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-ink-mute">Seules les coordonnées confirmées par le serveur sont affichées ici. Utilisez la carte complète pour le géocodage à la demande ou le GPS local.</p>
        </div>
      )}

      {mission.state === "AT_PICKUP" && <PickupPanel mission={mission} online={online} onDone={onNotice} />}

      <section aria-label="Points de passage" className="space-y-3">
        <StopCard kind="pickup" location={mission.pickup} vehicle={driver.vehicle} missionType={mission.type} highlighted={!closed && target === "pickup"} />
        <StopCard kind="destination" location={mission.destination} vehicle={driver.vehicle} missionType={mission.type} highlighted={!closed && target === "destination"} />
      </section>

      <ParcelsCard mission={mission} />
      <MissionTimeline mission={mission} />

      {mission.driverId !== null && !closed && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3.5">
          <div className="flex items-start gap-2.5 text-xs text-ink-soft">
            <ShieldQuestion size={18} className="mt-0.5 shrink-0 text-brand-700" aria-hidden="true" />
            <div>
              <p className="font-bold text-ink">Un blocage sur la route ?</p>
              <p>Colis endommagé, accès impossible, insécurité : informez le centre sans quitter votre mission.</p>
            </div>
          </div>
          <Button type="button" variant="secondary" className="min-h-[42px] rounded-xl text-xs" onClick={() => setIncidentOpen(true)} disabled={!online}>
            <Siren size={15} aria-hidden="true" />
            Signaler un incident
          </Button>
        </section>
      )}

      {hasDock && (
        <div className="sticky bottom-20 z-20 rounded-3xl border border-slate-200 bg-white/95 p-3 shadow-[0_12px_32px_rgba(13,27,62,0.18)] backdrop-blur lg:bottom-4">
          <div className="flex items-center gap-2.5">
            {mission.state === "ASSIGNED" && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[52px] shrink-0 rounded-2xl px-4 text-sm sm:px-5"
                  disabled={!online || rejectM.isPending || acceptM.isPending}
                  onClick={() => setRejectOpen(true)}
                >
                  Refuser
                </Button>
                <Button
                  type="button"
                  className="min-h-[52px] flex-1 rounded-2xl text-base"
                  loading={acceptM.isPending}
                  disabled={!online || rejectM.isPending}
                  onClick={() => acceptM.mutate(mission.id)}
                >
                  Accepter
                </Button>
              </>
            )}
            {mission.state === "ACCEPTED" && (
              <Button
                type="button"
                className="min-h-[52px] w-full rounded-2xl text-base"
                loading={arriveM.isPending}
                disabled={!online}
                onClick={() => arriveM.mutate(mission.id)}
              >
                <MapPinActionIcon />
                Je suis arrivé au point de collecte
              </Button>
            )}
            {mission.state === "COLLECTED" && (
              <Button
                type="button"
                className="min-h-[52px] w-full rounded-2xl text-base"
                loading={departM.isPending}
                disabled={!online}
                onClick={() => departM.mutate(mission.id)}
              >
                <Navigation size={19} aria-hidden="true" />
                Démarrer la livraison
              </Button>
            )}
            {mission.state === "OUT_FOR_DELIVERY" && (
              <Button
                type="button"
                className="min-h-[52px] w-full rounded-2xl text-base"
                disabled={!online}
                onClick={() => setCompleteOpen(true)}
              >
                <CheckCircle2 size={20} aria-hidden="true" />
                Confirmer la livraison
              </Button>
            )}
          </div>
          {!online && <p className="mt-2 text-center text-xs font-medium text-amber-900">Connexion requise pour valider cette étape auprès du serveur.</p>}
          {mission.state === "OUT_FOR_DELIVERY" && (
            <div className="mt-2 flex items-center justify-center">
              <button
                type="button"
                onClick={() => setFailOpen(true)}
                disabled={!online}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <AlertTriangle size={14} aria-hidden="true" />
                Signaler une livraison impossible
              </button>
            </div>
          )}
        </div>
      )}

      <CompleteModal open={completeOpen} mission={mission} online={online} onClose={() => setCompleteOpen(false)} onDone={onNotice} />
      <FailModal open={failOpen} mission={mission} online={online} onClose={() => setFailOpen(false)} onDone={onNotice} />
      <IncidentModal open={incidentOpen} mission={mission} online={online} onClose={() => setIncidentOpen(false)} onDone={onNotice} />
      <ReasonModal
        open={rejectOpen}
        title="Refuser cette mission ?"
        intro={`La mission ${mission.reference} retournera au centre logistique pour être réaffectée. Votre statut redeviendra disponible.`}
        label="Motif du refus"
        confirmLabel="Confirmer le refus"
        busy={rejectM.isPending}
        error={rejectM.isError ? errMsg(rejectM.error) : null}
        onConfirm={(reason) => rejectM.mutate({ id: mission.id, reason })}
        onClose={() => setRejectOpen(false)}
      />
    </div>
  );
}

function MapPinActionIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}
