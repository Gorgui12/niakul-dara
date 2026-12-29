import type { LogisticsMission, MissionState, VehicleType } from "@nakul/api-client";

const CLOSED_STATES = new Set<MissionState>(["COMPLETED", "FAILED", "CANCELLED"]);

export function isClosedMission(m: Pick<LogisticsMission, "state">): boolean {
  return CLOSED_STATES.has(m.state);
}

export function missionActivityAt(m: LogisticsMission): number {
  const lastHistory = m.history.length > 0 ? m.history[m.history.length - 1]!.at : null;
  return m.completedAt ?? lastHistory ?? m.acceptedAt ?? m.assignedAt ?? m.createdAt;
}

export function sortMissionsForDriver(missions: readonly LogisticsMission[]): LogisticsMission[] {
  return [...missions].sort((a, b) => {
    const ca = isClosedMission(a);
    const cb = isClosedMission(b);
    if (ca !== cb) return ca ? 1 : -1;
    if (!ca) return b.priority - a.priority || missionActivityAt(a) - missionActivityAt(b);
    return missionActivityAt(b) - missionActivityAt(a);
  });
}

const dakarDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dakar", year: "numeric", month: "2-digit", day: "2-digit" });
export function dakarDayKey(ms: number): string {
  const parts = dakarDayFmt.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function formatTime(ms: number): string {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Dakar" }).format(new Date(ms));
}

export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Dakar" }).format(new Date(ms));
}

export function formatRelativeDay(ms: number, now = Date.now()): string {
  const day = dakarDayKey(ms);
  if (day === dakarDayKey(now)) return "Aujourd'hui";
  if (day === dakarDayKey(now - 86_400_000)) return "Hier";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "Africa/Dakar" }).format(new Date(ms));
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${h} h` : `${h} h ${String(rest).padStart(2, "0")}`;
}

export function formatWeight(grams: number | null): string | null {
  if (grams === null || !Number.isFinite(grams) || grams <= 0) return null;
  if (grams >= 1000) return `${(grams / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} kg`;
  return `${Math.round(grams)} g`;
}

export interface DueInfo {
  label: string;
  short: string;
  overdue: boolean;
}

export function dueInfo(mission: LogisticsMission, now = Date.now()): DueInfo | null {
  if (mission.dueAt === null || isClosedMission(mission)) return null;
  const diff = mission.dueAt - now;
  if (diff < 0) {
    return { label: `En retard de ${formatDuration(-diff)}`, short: `Retard ${formatDuration(-diff)}`, overdue: true };
  }
  return {
    label: `À terminer avant ${formatTime(mission.dueAt)}`,
    short: `Avant ${formatTime(mission.dueAt)}`,
    overdue: false,
  };
}

export interface MissionStats {
  completed: number;
  failed: number;
  cancelled: number;
  parcelsDelivered: number;
  successRate: number | null;
  averageDurationMs: number | null;
  completedToday: number;
  totalLoaded: number;
}

export function computeMissionStats(missions: readonly LogisticsMission[], now = Date.now()): MissionStats {
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let parcelsDelivered = 0;
  let completedToday = 0;
  let durationSum = 0;
  let durationCount = 0;
  const todayKey = dakarDayKey(now);

  for (const m of missions) {
    if (m.state === "COMPLETED") {
      completed += 1;
      parcelsDelivered += m.parcelIds.length;
      if (m.completedAt !== null && dakarDayKey(m.completedAt) === todayKey) completedToday += 1;
      if (m.completedAt !== null && m.acceptedAt !== null && m.completedAt > m.acceptedAt) {
        durationSum += m.completedAt - m.acceptedAt;
        durationCount += 1;
      }
    } else if (m.state === "FAILED") {
      failed += 1;
    } else if (m.state === "CANCELLED") {
      cancelled += 1;
    }
  }

  const decided = completed + failed;
  return {
    completed,
    failed,
    cancelled,
    parcelsDelivered,
    successRate: decided > 0 ? Math.round((completed / decided) * 100) : null,
    averageDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : null,
    completedToday,
    totalLoaded: missions.length,
  };
}

export const STEP_LABELS = ["Validation", "Retrait", "En route", "Remise"] as const;

export function stepProgress(state: MissionState): number {
  switch (state) {
    case "ASSIGNED":
      return 0;
    case "ACCEPTED":
    case "AT_PICKUP":
      return 1;
    case "COLLECTED":
    case "OUT_FOR_DELIVERY":
      return 2;
    case "COMPLETED":
      return 4;
    default:
      return 0;
  }
}

export function missionHeadline(mission: LogisticsMission): string {
  switch (mission.state) {
    case "ASSIGNED":
      return "Nouvelle mission proposée";
    case "ACCEPTED":
      return mission.type === "RETURN_PICKUP" ? "Direction le retrait retour" : "Direction le point de retrait";
    case "AT_PICKUP":
      return "Vérifiez et récupérez les colis";
    case "COLLECTED":
      return "Prêt à prendre la route ?";
    case "OUT_FOR_DELIVERY":
      return "Direction le destinataire";
    case "COMPLETED":
      return "Mission accomplie avec succès";
    case "FAILED":
      return "Livraison non aboutie";
    case "CANCELLED":
      return "Mission annulée";
    default:
      return "Mission planifiée";
  }
}

export function nextTargetKey(state: MissionState): "pickup" | "destination" {
  return state === "ASSIGNED" || state === "ACCEPTED" || state === "AT_PICKUP" ? "pickup" : "destination";
}

export function vehicleSpeedKmh(vehicle: VehicleType): number {
  switch (vehicle) {
    case "PIETON":
      return 4.5;
    case "VELO":
      return 12;
    case "MOTO":
      return 22;
    default:
      return 18;
  }
}
