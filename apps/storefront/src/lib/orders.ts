import type { ParcelState } from "@nakul/api-client";

/** Explication en langage simple de chaque état de colis (uniquement les états réellement produits par le backend). */
export const STATE_HELP: Partial<Record<ParcelState, string>> = {
  CREATED: "Nous attendons la confirmation du paiement par le prestataire.",
  PAID: "Paiement confirmé. Le vendeur doit accepter la commande.",
  ACCEPTED: "Le vendeur a accepté la commande et va la préparer.",
  PREPARING: "Le vendeur prépare votre commande.",
  READY_FOR_PICKUP: "Le colis est prêt à être remis au transporteur.",
  PICKUP_ASSIGNED: "Le transporteur doit passer chez le vendeur.",
  PICKED_UP: "Le transporteur a récupéré le colis.",
  IN_TRANSIT: "Le colis est en route.",
  OUT_FOR_DELIVERY: "Le colis est en cours de livraison : gardez votre téléphone à portée.",
  DELIVERED: "Le colis a été remis. En cas de problème, signalez-le ci-dessous.",
  DELIVERY_FAILED: "La livraison n'a pas abouti. Le transporteur ou le support vous contactera.",
  REJECTED: "Le vendeur n'a pas pu honorer la commande. Le remboursement est traité.",
  REFUND_PENDING: "Le remboursement est en cours de traitement.",
  REFUNDED: "Le remboursement a été effectué.",
  CANCELLED: "La commande a été annulée.",
  EXPIRED: "Le paiement n'a pas été confirmé à temps : la commande a expiré et le stock a été libéré.",
  RETURN_TO_SELLER: "Le colis retourne chez le vendeur.",
  RETURN_REQUESTED: "Une demande de retour est en cours d'examen.",
  COMPLETED: "La commande est terminée.",
};

/** Étapes du parcours nominal, pour la barre de progression (les états hors parcours n'affichent pas de barre). */
export const HAPPY_PATH: ParcelState[] = ["PAID", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"];
export function progress(state: ParcelState): { step: number; total: number } | null {
  const i = state === "COMPLETED" ? HAPPY_PATH.length - 1 : state === "PICKUP_ASSIGNED" ? HAPPY_PATH.indexOf("READY_FOR_PICKUP") : HAPPY_PATH.indexOf(state);
  return i < 0 ? null : { step: i + 1, total: HAPPY_PATH.length };
}
