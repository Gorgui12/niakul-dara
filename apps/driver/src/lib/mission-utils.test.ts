import { describe, expect, it } from "vitest";
import type { LogisticsMission, MissionState } from "@nakul/api-client";
import {
  computeMissionStats,
  dakarDayKey,
  dueInfo,
  formatDuration,
  formatTime,
  formatWeight,
  isClosedMission,
  missionHeadline,
  nextTargetKey,
  sortMissionsForDriver,
  stepProgress,
  vehicleSpeedKmh,
} from "./mission-utils.js";

const loc = (label: string) => ({ label, city: "Dakar", line: "Rue 1", contactName: "Awa", phone: "770000000", instructions: "", point: null });

const mk = (id: string, state: MissionState, over: Partial<LogisticsMission> = {}): LogisticsMission => ({
  id,
  reference: id.toUpperCase(),
  type: "DELIVERY",
  state,
  driverId: "drv_1",
  parcelIds: ["p1"],
  pickup: loc("Boutique"),
  destination: loc("Client"),
  zone: "Plateau",
  priority: 0,
  createdAt: 1_000,
  dueAt: null,
  assignedAt: 1_000,
  acceptedAt: null,
  collectedAt: null,
  completedAt: null,
  attempts: 0,
  deliveryCodeHash: "hash",
  history: [],
  ...over,
});

describe("mission-utils", () => {
  it("distingue les états non actionnables pour le livreur", () => {
    expect(isClosedMission(mk("a", "ASSIGNED"))).toBe(false);
    expect(isClosedMission(mk("b", "OUT_FOR_DELIVERY"))).toBe(false);
    expect(isClosedMission(mk("c", "FAILED"))).toBe(true);
    expect(isClosedMission(mk("d", "COMPLETED"))).toBe(true);
    expect(isClosedMission(mk("e", "CANCELLED"))).toBe(true);
  });

  it("trie les missions prioritaires actives avant les closes, closes par activité décroissante", () => {
    const doneOld = mk("old", "COMPLETED", { completedAt: 5_000 });
    const doneNew = mk("new", "COMPLETED", { completedAt: 9_000 });
    const normal = mk("normal", "ACCEPTED", { priority: 0 });
    const urgent = mk("urgent", "ASSIGNED", { priority: 2 });
    const sorted = sortMissionsForDriver([doneOld, normal, doneNew, urgent]);
    expect(sorted.map((m) => m.id)).toEqual(["urgent", "normal", "new", "old"]);
  });

  it("formate les durées, les poids et le fuseau de Dakar", () => {
    expect(formatDuration(20_000)).toBe("< 1 min");
    expect(formatDuration(45 * 60_000)).toBe("45 min");
    expect(formatDuration(90 * 60_000)).toBe("1 h 30");
    expect(formatWeight(null)).toBeNull();
    expect(formatWeight(0)).toBeNull();
    expect(formatWeight(450)).toBe("450 g");
    expect(formatWeight(2_500)).toContain("kg");
    expect(formatTime(Date.UTC(2026, 0, 1, 15, 30))).toBe("15:30");
    expect(dakarDayKey(Date.UTC(2026, 0, 1, 23, 30))).toBe("2026-01-01");
    expect(dakarDayKey(Date.UTC(2026, 0, 2, 0, 30))).toBe("2026-01-02");
  });

  it("calcule l'échéance uniquement pour les missions non closes", () => {
    expect(dueInfo(mk("a", "ASSIGNED"), 10_000)).toBeNull();
    const overdue = dueInfo(mk("b", "ACCEPTED", { dueAt: 5_000 }), 10_000);
    expect(overdue?.overdue).toBe(true);
    expect(overdue?.label).toContain("En retard");
    const future = dueInfo(mk("c", "ACCEPTED", { dueAt: 65_000 }), 10_000);
    expect(future?.overdue).toBe(false);
    expect(future?.label).toContain("avant");
    expect(dueInfo(mk("d", "COMPLETED", { dueAt: 5_000 }), 10_000)).toBeNull();
  });

  it("calcule des statistiques fidèles sans inventer de gains", () => {
    const now = Date.UTC(2026, 5, 10, 12, 0);
    const dayStart = Date.UTC(2026, 5, 10, 0, 0);
    const missions = [
      mk("c1", "COMPLETED", { completedAt: dayStart + 3_600_000, acceptedAt: dayStart + 2_700_000, parcelIds: ["a", "b"] }),
      mk("c2", "COMPLETED", { completedAt: dayStart - 3_600_000, acceptedAt: dayStart - 5_400_000, parcelIds: ["a"] }),
      mk("f1", "FAILED", { attempts: 2 }),
      mk("x1", "CANCELLED"),
      mk("open", "ACCEPTED"),
    ];
    const s = computeMissionStats(missions, now);
    expect(s.completed).toBe(2);
    expect(s.failed).toBe(1);
    expect(s.cancelled).toBe(1);
    expect(s.parcelsDelivered).toBe(3);
    expect(s.successRate).toBe(67);
    expect(s.averageDurationMs).toBe((900_000 + 1_800_000) / 2);
    expect(s.completedToday).toBe(1);
    expect(s.totalLoaded).toBe(5);
  });

  it("expose une progression d'étapes cohérente", () => {
    expect(stepProgress("ASSIGNED")).toBe(0);
    expect(stepProgress("AT_PICKUP")).toBe(1);
    expect(stepProgress("OUT_FOR_DELIVERY")).toBe(2);
    expect(stepProgress("COMPLETED")).toBe(4);
    expect(nextTargetKey("AT_PICKUP")).toBe("pickup");
    expect(nextTargetKey("OUT_FOR_DELIVERY")).toBe("destination");
    expect(missionHeadline(mk("h", "OUT_FOR_DELIVERY"))).toBe("Direction le destinataire");
    expect(vehicleSpeedKmh("VELO")).toBeLessThan(vehicleSpeedKmh("MOTO"));
  });
});
