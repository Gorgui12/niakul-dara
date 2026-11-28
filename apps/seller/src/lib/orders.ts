import type { ParcelState } from "@nakul/api-client";

export const ACTION_LABEL = { accept: "Accepter", reject: "Refuser", prepare: "Commencer la préparation", ready: "Marquer prête pour collecte" } as const;

/** Qui doit agir ensuite, état par état. Informatif : les droits réels sont contrôlés par le serveur. */
export const NEXT_STEP: Partial<Record<ParcelState, { who: "VENDEUR" | "TRANSPORTEUR" | "ÑAKUL DARA" | "CLIENT" | "AUCUN"; text: string }>> = {
  PAID: { who: "VENDEUR", text: "Le client a payé. Acceptez ou refusez cette commande (un refus doit être motivé et entraîne un remboursement)." },
  ACCEPTED: { who: "VENDEUR", text: "Commande acceptée : lancez la préparation quand vous commencez à emballer." },
  PREPARING: { who: "VENDEUR", text: "Emballez le colis puis marquez-le prêt pour la collecte." },
  READY_FOR_PICKUP: { who: "TRANSPORTEUR", text: "Colis prêt : en attente de l'affectation d'une collecte. Gardez-le emballé et accessible." },
  PICKUP_ASSIGNED: { who: "TRANSPORTEUR", text: "Collecte planifiée : remettez le colis au transporteur. Seul le scan du transporteur confirme la collecte." },
  PICKED_UP: { who: "TRANSPORTEUR", text: "Colis collecté. Le stock a été décompté." },
  IN_TRANSIT: { who: "TRANSPORTEUR", text: "Colis en transit vers le client." },
  OUT_FOR_DELIVERY: { who: "TRANSPORTEUR", text: "Livraison en cours. Seule l'attestation du transporteur confirme la livraison." },
  DELIVERED: { who: "ÑAKUL DARA", text: "Livrée. Votre part est enregistrée au registre comptable (en attente de libération)." },
  DELIVERY_FAILED: { who: "ÑAKUL DARA", text: "La livraison a échoué : l'équipe ÑAKUL DARA et le transporteur reprennent contact avec le client." },
  RETURN_TO_SELLER: { who: "ÑAKUL DARA", text: "Le colis revient chez vous : conservez-le en l'état, l'équipe vous indiquera la suite." },
  RETURN_REQUESTED: { who: "ÑAKUL DARA", text: "Le client a demandé un retour. La décision appartient à ÑAKUL DARA." },
  REFUND_PENDING: { who: "ÑAKUL DARA", text: "Remboursement du client en cours de traitement par la plateforme." },
  REFUNDED: { who: "AUCUN", text: "Le client a été remboursé. Aucune action de votre part." },
  REJECTED: { who: "AUCUN", text: "Vous avez refusé cette commande." },
  COMPLETED: { who: "AUCUN", text: "Commande terminée." },
  CANCELLED: { who: "AUCUN", text: "Commande annulée." },
};

export const ACTOR_LABEL: Record<string, string> = { SELLER: "Vous", SYSTEM: "Système", CARRIER: "Transporteur", BUYER: "Client", SUPPORT: "Support", OPERATOR: "Opérateur" };

/** États proposés dans le filtre de la liste (tous réels dans la machine d'états). */
export const FILTER_STATES: ParcelState[] = ["PAID", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "PICKUP_ASSIGNED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED", "RETURN_REQUESTED", "REFUND_PENDING", "REFUNDED", "REJECTED", "COMPLETED"];
