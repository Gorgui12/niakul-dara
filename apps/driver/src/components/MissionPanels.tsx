import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, useApi } from "@nakul/ui";
import type { LogisticsLocation, LogisticsMission, LogisticsParcel, VehicleType } from "@nakul/api-client";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronDown,
  Clock,
  Flag,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  Scale,
  Store,
} from "lucide-react";
import { ACTOR_LABEL, L_PARCEL_STATE, missionEventLabel } from "../lib/labels.js";
import { addressQuery, formatDistance, navigationLinks, telHref } from "../lib/geo.js";
import { formatRelativeDay, formatTime, formatWeight, isClosedMission } from "../lib/mission-utils.js";
import { cx, errMsg } from "../lib/ui.js";
import { CopyButton } from "./common.js";

export function useDriverMissionDetail(missionId: string, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ["driver", "mission", missionId],
    queryFn: () => api.driver.mission(missionId),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}

export function StopCard({
  kind,
  location,
  vehicle,
  highlighted = false,
  missionType = "DELIVERY",
  distanceKm = null,
}: {
  kind: "pickup" | "destination";
  location: LogisticsLocation;
  vehicle: VehicleType;
  highlighted?: boolean;
  missionType?: LogisticsMission["type"];
  distanceKm?: number | null;
}) {
  const nav = navigationLinks(location, vehicle);
  const isPickup = kind === "pickup";
  const title = isPickup ? "Collecte" : missionType === "RETURN_PICKUP" ? "Retour vendeur" : "Livraison";
  const Icon = isPickup ? Package : Flag;

  return (
    <div
      className={cx(
        "rounded-2xl border p-4 transition-colors",
        highlighted ? "border-brand-300 bg-brand-50/60 ring-1 ring-brand-100" : "border-slate-200 bg-white",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={cx("flex h-8 w-8 items-center justify-center rounded-xl", isPickup ? "bg-brand-600 text-white" : "bg-emerald-700 text-white")}>
            <Icon size={16} aria-hidden="true" />
          </span>
          <span className={cx("text-xs font-extrabold uppercase tracking-wider", isPickup ? "text-brand-700" : "text-emerald-800")}>{title}</span>
        </div>
        {highlighted && <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-[11px] font-bold text-white">Prochaine étape</span>}
      </div>

      <div className="mt-3 space-y-1">
        <p className="text-base font-bold text-ink">{location.label || location.city}</p>
        <p className="flex items-start gap-1.5 text-sm text-ink-soft">
          <MapPin size={15} className="mt-0.5 shrink-0 text-ink-mute" aria-hidden="true" />
          <span className="min-w-0 break-words">{location.line}{location.city ? ` · ${location.city}` : ""}</span>
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-ink">{location.contactName || "Contact sur place"}</p>
          <a href={telHref(location.phone)} className="text-xs font-medium tabular text-brand-700 hover:underline">{location.phone}</a>
        </div>
        {distanceKm !== null && (
          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-brand-700 ring-1 ring-brand-100">À {formatDistance(distanceKm)}</span>
        )}
      </div>

      {location.instructions && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
          <p><span className="font-bold">Consigne : </span>{location.instructions}</p>
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <a
          href={nav.google}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 text-sm font-semibold text-white transition hover:bg-brand-700"
        >
          <Navigation size={16} aria-hidden="true" />
          Itinéraire
        </a>
        <a
          href={telHref(location.phone)}
          aria-label={`Appeler ${location.contactName || (isPickup ? "le vendeur" : "le destinataire")}`}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-ink transition hover:bg-slate-50"
        >
          <Phone size={16} aria-hidden="true" className="text-brand-700" />
          Appeler
        </a>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs">
        <a href={nav.waze} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[36px] items-center gap-1 font-semibold text-ink-soft hover:text-brand-700 hover:underline">
          Ouvrir dans Waze
        </a>
        <CopyButton value={addressQuery(location)} label={isPickup ? "Copier l'adresse de collecte" : "Copier l'adresse de livraison"} />
      </div>
    </div>
  );
}

export function ParcelsList({ parcels }: { parcels: LogisticsParcel[] }) {
  return (
    <ul className="space-y-2.5">
      {parcels.map((p) => {
        const weight = formatWeight(p.weightGrams);
        return (
          <li key={p.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Box size={17} className="shrink-0 text-brand-700" aria-hidden="true" />
                <span className="font-bold tabular text-ink">{p.reference}</span>
              </div>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-soft ring-1 ring-slate-200">{L_PARCEL_STATE[p.state]}</span>
            </div>
            <p className="mt-1.5 text-sm text-ink">{p.description || "Colis à transporter"}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-mute">
              {p.storeName && <span className="inline-flex items-center gap-1"><Store size={13} aria-hidden="true" />{p.storeName}</span>}
              {weight && <span className="inline-flex items-center gap-1"><Scale size={13} aria-hidden="true" />{weight}</span>}
            </div>
            {p.instructions && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Consigne colis : {p.instructions}</p>}
          </li>
        );
      })}
    </ul>
  );
}

export function ParcelsCard({ mission }: { mission: LogisticsMission }) {
  const canLoad = mission.driverId !== null;
  const q = useDriverMissionDetail(mission.id, canLoad);
  const [open, setOpen] = useState(!isClosedMission(mission));

  return (
    <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-3xl px-5 py-4 text-left transition hover:bg-slate-50"
      >
        <span className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
            <Package size={20} aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm font-bold text-ink">Colis de la mission</span>
            <span className="block text-xs text-ink-mute">{mission.parcelIds.length} colis à transporter · détails et poids</span>
          </span>
        </span>
        <ChevronDown size={20} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-100 px-5 pb-5 pt-4">
          {q.isLoading && (
            <div className="space-y-2" aria-label="Chargement des colis">
              <div className="h-20 animate-pulse rounded-2xl bg-slate-100" />
              <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
            </div>
          )}
          {q.isError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs text-ink-mute">
              <span>Le détail des colis n'a pas pu être chargé pour le moment.</span>
              <button type="button" onClick={() => void q.refetch()} className="font-bold text-brand-700 hover:underline">Recharger</button>
            </div>
          )}
          {q.data && <ParcelsList parcels={q.data.parcels} />}
        </div>
      )}
    </section>
  );
}

export function PickupPanel({ mission, online, onDone }: { mission: LogisticsMission; online: boolean; onDone?: (message: string) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const q = useDriverMissionDetail(mission.id, mission.driverId !== null);
  const [collected, setCollected] = useState<string[]>([]);

  const toggle = (id: string) => setCollected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const allSelected = mission.parcelIds.length > 0 && collected.length >= mission.parcelIds.length;

  const m = useMutation({
    mutationFn: () => {
      const missing = mission.parcelIds.filter((id) => !collected.includes(id));
      return api.driver.pickup(mission.id, collected, missing);
    },
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ["driver"] });
      onDone?.(
        mission.parcelIds.length - collected.length > 0
          ? "Collecte confirmée. Les colis manquants ont été signalés au centre logistique."
          : "Tous les colis ont été confirmés collectés. Vous pouvez prendre la route.",
      );
      void updated;
    },
  });

  const rows: Array<{ id: string; title: string; sub: string }> = q.data
    ? q.data.parcels.map((p) => ({ id: p.id, title: p.reference, sub: `${p.description || "Colis"}${formatWeight(p.weightGrams) ? ` · ${formatWeight(p.weightGrams)}` : ""}` }))
    : mission.parcelIds.map((id, i) => ({ id, title: `Colis ${i + 1}`, sub: `Référence interne ${id}` }));

  return (
    <section className="space-y-4 rounded-3xl border-2 border-brand-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-600 text-white">
            <PackageCheck size={22} aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-base font-bold text-ink">Contrôle des colis au retrait</h3>
            <p className="text-xs text-ink-mute">Cochez uniquement les colis réellement en votre possession.</p>
          </div>
        </div>
        <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold tabular text-brand-700">{collected.length} / {mission.parcelIds.length}</span>
      </div>

      {q.isLoading && <p className="text-xs font-medium text-ink-mute">Chargement des références colis…</p>}
      {q.isError && <Alert tone="warning">Impossible de récupérer les étiquettes détaillées. Vérifiez les colis physiques avec le point de collecte.</Alert>}

      <ul className="space-y-2.5">
        {rows.map((r) => {
          const checked = collected.includes(r.id);
          return (
            <li key={r.id}>
              <label className={cx(
                "flex min-h-[56px] cursor-pointer items-center gap-3 rounded-2xl border-2 p-3.5 transition",
                checked ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white hover:border-slate-300",
              )}>
                <input type="checkbox" checked={checked} onChange={() => toggle(r.id)} className="h-5 w-5 shrink-0 accent-brand-600" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-ink">{r.title}</span>
                  <span className="block break-words text-xs text-ink-soft">{r.sub}</span>
                </span>
                {checked && <CheckCircle2 size={20} className="shrink-0 text-brand-700" aria-hidden="true" />}
              </label>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollected(allSelected ? [] : mission.parcelIds)}
          className="min-h-[40px] rounded-lg px-2 text-xs font-bold text-brand-700 hover:bg-brand-50"
        >
          {allSelected ? "Tout décocher" : "Tout sélectionner"}
        </button>
        <span className="text-xs text-ink-mute">{collected.length} sélectionné(s)</span>
      </div>

      {collected.length > 0 && collected.length < mission.parcelIds.length && (
        <Alert tone="warning">
          {mission.parcelIds.length - collected.length} colis non coché(s) seront signalés manquants et un incident sera ouvert au centre logistique.
        </Alert>
      )}
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {!online && <p className="text-xs font-medium text-amber-900">Vous êtes hors ligne : reconnectez-vous pour confirmer la collecte.</p>}

      <Button
        type="button"
        className="min-h-[52px] w-full rounded-2xl text-base"
        loading={m.isPending}
        disabled={collected.length === 0 || !online}
        onClick={() => m.mutate()}
      >
        Confirmer la collecte ({collected.length}/{mission.parcelIds.length})
      </Button>
    </section>
  );
}

export function MissionTimeline({ mission }: { mission: LogisticsMission }) {
  const [open, setOpen] = useState(false);
  const entries = [...mission.history].reverse();
  return (
    <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-3xl px-5 py-4 text-left transition hover:bg-slate-50"
      >
        <span className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
            <Clock size={19} aria-hidden="true" />
          </span>
          <span>
            <span className="block text-sm font-bold text-ink">Journal de la mission</span>
            <span className="block text-xs text-ink-mute">{mission.history.length} événement(s) horodaté(s)</span>
          </span>
        </span>
        <ChevronDown size={20} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && (
        <div className="border-t border-slate-100 px-5 pb-5 pt-4">
          {entries.length === 0 ? (
            <p className="text-xs text-ink-mute">Aucun événement enregistré pour cette mission.</p>
          ) : (
            <ol className="relative ml-2 space-y-4 border-l-2 border-slate-100 pl-5">
              {entries.map((e, idx) => (
                <li key={`${e.at}-${idx}`} className="relative">
                  <span className={cx("absolute -left-[27px] top-1 h-3 w-3 rounded-full ring-4 ring-white", e.to === "COMPLETED" ? "bg-emerald-600" : e.to === "FAILED" || e.to === "CANCELLED" ? "bg-red-600" : idx === 0 ? "bg-brand-600" : "bg-slate-300")} />
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-sm font-semibold text-ink">{missionEventLabel(e.event)}</p>
                    <p className="text-[11px] tabular text-ink-mute">{formatRelativeDay(e.at)} · {formatTime(e.at)}</p>
                  </div>
                  {e.note && <p className="mt-0.5 break-words text-xs text-ink-soft">{e.note}</p>}
                  <p className="mt-0.5 text-[11px] font-medium text-ink-mute">Par : {ACTOR_LABEL[e.actor] ?? e.actor}{e.from ? ` · ${e.from} → ${e.to}` : ""}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}

export function DetailSummary({ mission }: { mission: LogisticsMission }) {
  const items = [
    { label: "Créée le", value: mission.createdAt ? `${formatRelativeDay(mission.createdAt)} ${formatTime(mission.createdAt)}` : "—" },
    { label: "Acceptée", value: mission.acceptedAt ? `${formatRelativeDay(mission.acceptedAt)} ${formatTime(mission.acceptedAt)}` : "—" },
    { label: "Collectée", value: mission.collectedAt ? `${formatRelativeDay(mission.collectedAt)} ${formatTime(mission.collectedAt)}` : "—" },
    { label: "Terminée", value: mission.completedAt ? `${formatRelativeDay(mission.completedAt)} ${formatTime(mission.completedAt)}` : "—" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2.5">
      {items.map((it) => (
        <div key={it.label} className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-medium text-ink-mute">{it.label}</dt>
          <dd className="mt-0.5 text-xs font-bold tabular text-ink">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
