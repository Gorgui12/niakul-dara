import type { TicketPriority, TicketStatus } from "@nakul/api-client";
import type { Tone } from "@nakul/ui";

/** Couleurs d'affichage des dossiers de support (le libellé du statut vient du serveur). */
export const PRIORITY_LABEL: Record<TicketPriority, string> = { LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };

export const statusTone = (status: TicketStatus): Tone =>
  status === "RESOLVED" ? "success" : status === "CLOSED" ? "neutral" : status === "ESCALATED" ? "danger" : status === "WAITING_SELLER" ? "warning" : "info";

export const priorityTone = (priority: TicketPriority): Tone =>
  priority === "URGENT" ? "danger" : priority === "HIGH" ? "warning" : "neutral";

export function remaining(ms: number): string {
  if (ms <= 0) return "dépassé";
  const h = Math.floor(ms / 3_600_000);
  if (h >= 48) return `${Math.round(h / 24)} j`;
  if (h >= 1) return `${h} h`;
  return `${Math.max(1, Math.floor(ms / 60_000))} min`;
}
