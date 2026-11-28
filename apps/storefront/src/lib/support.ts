import type { DecisionType, HelpGroup, TicketPriority, TicketStatus, TicketType } from "@nakul/api-client";
import type { Tone } from "@/ui";

/** Libellés et couleurs d'affichage des dossiers de support. Le statut lisible vient du serveur ; ici on ne fait que colorer. */
export const HELP_GROUP_LABEL: Record<HelpGroup, string> = {
  ORDER: "Commandes", PAYMENT: "Paiements", DELIVERY: "Livraison", SELLER: "Vendeurs", ACCOUNT: "Compte", PLATFORM: "Plateforme",
};

export const PRIORITY_LABEL: Record<TicketPriority, string> = { LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };

export const TICKET_TYPE_LABEL: Record<TicketType, string> = { REQUEST: "Demande", CLAIM: "Réclamation", DISPUTE: "Litige", INCIDENT: "Incident" };

export const DECISION_TYPE_LABEL: Record<DecisionType, string> = {
  NONE: "Aucune action", GESTURE: "Geste commercial", REPLACEMENT: "Remplacement", REPAIR: "Réparation",
  RETURN: "Retour", REFUND_PARTIAL: "Remboursement partiel", REFUND_FULL: "Remboursement total", REJECT: "Rejet de la demande",
};

const CLOSED: TicketStatus[] = ["RESOLVED", "CLOSED"];
export const statusTone = (status: TicketStatus): Tone =>
  status === "RESOLVED" ? "success" : status === "CLOSED" ? "neutral" : status === "ESCALATED" ? "danger" : CLOSED.includes(status) ? "success" : status === "WAITING_CUSTOMER" ? "warning" : "info";

export const priorityTone = (priority: TicketPriority): Tone =>
  priority === "URGENT" ? "danger" : priority === "HIGH" ? "warning" : "neutral";

/** Délai restant lisible ; null si le dossier est clos sans échéance. */
export function remaining(ms: number): string {
  if (ms <= 0) return "dépassé";
  const h = Math.floor(ms / 3_600_000);
  if (h >= 48) return `${Math.round(h / 24)} j`;
  if (h >= 1) return `${h} h`;
  return `${Math.max(1, Math.floor(ms / 60_000))} min`;
}
