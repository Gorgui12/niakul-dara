import type { ParcelState } from "@nakul/api-client";

/** Les montants arrivent en unité mineure ; le XOF n'a pas de décimales. */
export function formatMoney(minor: number, currency = "XOF"): string {
  if (currency === "XOF") return `${new Intl.NumberFormat("fr-FR").format(minor).replace(/[  ]/g, " ")} FCFA`;
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(minor / 100);
}

export function formatDate(ms: number): string {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Dakar" }).format(new Date(ms));
}

export const STATE_LABEL: Record<ParcelState, string> = {
  CREATED: "En attente de paiement", EXPIRED: "Expirée", PAID: "Payée — en attente du vendeur", ACCEPTED: "Acceptée par le vendeur",
  REJECTED: "Refusée par le vendeur", REFUND_PENDING: "Remboursement en cours", REFUNDED: "Remboursée", PREPARING: "En préparation",
  READY_FOR_PICKUP: "Prête à être collectée", PICKUP_ASSIGNED: "Collecte planifiée", PICKED_UP: "Collectée", IN_TRANSIT: "En transit",
  OUT_FOR_DELIVERY: "En cours de livraison", DELIVERED: "Livrée", DELIVERY_FAILED: "Livraison échouée", RETURN_TO_SELLER: "Retour au vendeur",
  RETURN_REQUESTED: "Retour demandé", COMPLETED: "Terminée", CANCELLED: "Annulée",
};

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export function stateTone(s: ParcelState): Tone {
  if (["DELIVERED", "COMPLETED", "REFUNDED"].includes(s)) return "success";
  if (["REJECTED", "CANCELLED", "EXPIRED", "DELIVERY_FAILED", "RETURN_TO_SELLER"].includes(s)) return "danger";
  if (["CREATED", "PAID", "REFUND_PENDING", "RETURN_REQUESTED"].includes(s)) return "warning";
  return "info";
}

export const PAYMENT_LABEL: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Paiement en attente", tone: "warning" },
  SUCCEEDED: { label: "Payé", tone: "success" },
  FAILED: { label: "Paiement échoué", tone: "danger" },
  EXPIRED: { label: "Paiement expiré", tone: "danger" },
  INITIATED: { label: "Paiement en attente", tone: "warning" },
};
export const paymentInfo = (s: string) => PAYMENT_LABEL[s] ?? { label: s, tone: "neutral" as Tone };
