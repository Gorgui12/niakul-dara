import { useState } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Alert, Button, useApi } from "@nakul/ui";
import type { LogisticsDriver, LogisticsMission } from "@nakul/api-client";
import { Check, Copy } from "lucide-react";
import { DRIVER_STATUS } from "../lib/labels.js";
import { cx, errMsg } from "../lib/ui.js";

export function isCourseLocked(driver: LogisticsDriver): boolean {
  return driver.status === "ON_MISSION";
}

export function applyMissionUpdate(qc: QueryClient, updated: LogisticsMission): void {
  qc.setQueryData<{ driver: LogisticsDriver; missions: LogisticsMission[] }>(["driver", "me"], (old) => {
    if (!old) return old;
    if (updated.driverId === null) return { ...old, missions: old.missions.filter((m) => m.id !== updated.id) };
    const exists = old.missions.some((m) => m.id === updated.id);
    return { ...old, missions: exists ? old.missions.map((m) => (m.id === updated.id ? updated : m)) : [updated, ...old.missions] };
  });
  void qc.invalidateQueries({ queryKey: ["driver"] });
}

export function AvailabilityControl({
  driver,
  online,
  busyCourse = false,
  layout = "switch",
  onNotice,
}: {
  driver: LogisticsDriver;
  online: boolean;
  busyCourse?: boolean;
  layout?: "switch" | "buttons" | "mini";
  onNotice?: ((message: string) => void) | undefined;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (status: "AVAILABLE" | "UNAVAILABLE") => api.driver.availability(status),
    onSuccess: (updated, status) => {
      qc.setQueryData<{ driver: LogisticsDriver; missions: LogisticsMission[] }>(["driver", "me"], (old) => (old ? { ...old, driver: updated } : old));
      void qc.invalidateQueries({ queryKey: ["driver"] });
      onNotice?.(status === "AVAILABLE" ? "Vous êtes maintenant disponible pour de nouvelles missions." : "Vous êtes passé en pause. Le centre logistique voit votre statut.");
    },
    onError: (error) => {
      if (layout === "mini") onNotice?.(`Disponibilité non modifiée : ${errMsg(error)}`);
    },
  });

  const st = DRIVER_STATUS[driver.status];
  const canToggle = (driver.status === "AVAILABLE" || driver.status === "UNAVAILABLE") && !busyCourse;
  const disabled = !canToggle || m.isPending || !online;

  if (layout === "buttons") {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-ink">Statut de réception des courses</p>
            <p className="text-xs text-ink-mute">
              {driver.status === "AVAILABLE" ? "Vous pouvez recevoir de nouvelles affectations." : driver.status === "UNAVAILABLE" ? "Vous êtes en pause (indisponible)." : st.label}
            </p>
          </div>
          <span className={cx("inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold", driver.status === "AVAILABLE" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700")}>
            <span className={cx("h-2 w-2 rounded-full", driver.status === "AVAILABLE" ? "bg-emerald-600" : "bg-slate-500")} />
            {st.label}
          </span>
        </div>
        {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
        {(driver.status === "ON_MISSION" || busyCourse) && (
          <Alert tone="info">Vous êtes en course. Terminez votre mission en cours avant de changer votre disponibilité.</Alert>
        )}
        {driver.status === "SUSPENDED" && <Alert tone="danger">Votre compte est suspendu. Contactez immédiatement le centre logistique.</Alert>}
        {!online && <p className="text-xs text-amber-900">Connexion internet requise pour modifier votre disponibilité.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant={driver.status === "AVAILABLE" ? "primary" : "secondary"}
            className="min-h-[48px] rounded-xl"
            disabled={disabled}
            loading={m.isPending && m.variables === "AVAILABLE"}
            onClick={() => m.mutate("AVAILABLE")}
          >
            Disponible
          </Button>
          <Button
            type="button"
            variant={driver.status === "UNAVAILABLE" ? "primary" : "secondary"}
            className="min-h-[48px] rounded-xl"
            disabled={disabled}
            loading={m.isPending && m.variables === "UNAVAILABLE"}
            onClick={() => m.mutate("UNAVAILABLE")}
          >
            En pause
          </Button>
        </div>
      </div>
    );
  }

  if (layout === "mini") {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={driver.status === "AVAILABLE"}
        aria-label="Disponibilité pour recevoir des missions"
        title={canToggle ? (driver.status === "AVAILABLE" ? "Passer en pause" : "Se rendre disponible") : st.label}
        disabled={disabled}
        onClick={() => m.mutate(driver.status === "AVAILABLE" ? "UNAVAILABLE" : "AVAILABLE")}
        className={cx(
          "relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2",
          driver.status === "AVAILABLE" ? "bg-emerald-600" : "bg-slate-300",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        )}
      >
        <span className={cx("inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform", driver.status === "AVAILABLE" ? "translate-x-7" : "translate-x-1")} />
      </button>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={cx("relative inline-flex h-6 w-6 items-center justify-center", driver.status === "AVAILABLE" && "nd-dot-live")}>
            <span className={cx("h-2.5 w-2.5 rounded-full", driver.status === "AVAILABLE" ? "bg-emerald-500" : driver.status === "ON_MISSION" ? "bg-brand-500" : driver.status === "SUSPENDED" ? "bg-red-600" : "bg-slate-400")} />
          </span>
          <div>
            <span className="block text-sm font-bold leading-tight text-ink">{st.label}</span>
            <span className="block text-[11px] text-ink-mute">
              {driver.status === "AVAILABLE" ? "Ouvert aux missions" : driver.status === "ON_MISSION" ? "Course en cours" : driver.status === "UNAVAILABLE" ? "En pause" : "Statut compte"}
            </span>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={driver.status === "AVAILABLE"}
          aria-label="Disponibilité pour recevoir des missions"
          disabled={disabled}
          onClick={() => m.mutate(driver.status === "AVAILABLE" ? "UNAVAILABLE" : "AVAILABLE")}
          className={cx(
            "relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2",
            driver.status === "AVAILABLE" ? "bg-emerald-600" : "bg-slate-300",
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          )}
        >
          <span className={cx("inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform", driver.status === "AVAILABLE" ? "translate-x-7" : "translate-x-1")} />
        </button>
      </div>
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
    </div>
  );
}

export function CopyButton({ value, label, compact = true }: { value: string; label: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand?.("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={copied ? "Adresse copiée" : label}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-brand-700 transition hover:bg-brand-50",
        compact ? "h-9 px-2 text-xs" : "min-h-[42px] px-3 text-sm",
      )}
    >
      {copied ? <Check size={15} aria-hidden="true" className="text-emerald-700" /> : <Copy size={15} aria-hidden="true" />}
      <span>{copied ? "Copié" : "Copier"}</span>
    </button>
  );
}

export function MapSkeleton({ label = "Chargement de la carte…" }: { label?: string }) {
  return (
    <div className="flex h-full min-h-[280px] w-full flex-col items-center justify-center gap-3 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] bg-[size:20px_20px] text-sm font-medium text-ink-mute">
      <span className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" role="status" aria-label={label} />
      <span>{label}</span>
    </div>
  );
}
