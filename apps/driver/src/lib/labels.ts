import type {
  DriverStatus,
  DriverVerificationStatus,
  FailureReason,
  IncidentKind,
  LogisticsParcelState,
  MissionState,
  MissionType,
  VehicleType,
} from "@nakul/api-client";
import type { Tone } from "@nakul/ui";

export const MISSION_TYPE_LABEL: Record<MissionType, string> = { DELIVERY: "Livraison client", RETURN_PICKUP: "Reprise retour" };
export const MISSION_TYPE_SHORT: Record<MissionType, string> = { DELIVERY: "Livraison", RETURN_PICKUP: "Retour" };

export const MISSION_STATE: Record<MissionState, { label: string; tone: Tone; hint: string }> = {
  UNASSIGNED: { label: "Non affectée", tone: "warning", hint: "En attente d'affectation par le centre logistique." },
  ASSIGNED: { label: "À accepter", tone: "warning", hint: "Vérifiez les points de passage puis acceptez ou refusez la mission." },
  ACCEPTED: { label: "Vers la collecte", tone: "info", hint: "Rendez-vous au point de collecte et contactez le vendeur à votre arrivée." },
  AT_PICKUP: { label: "Au point de collecte", tone: "info", hint: "Vérifiez l'état des colis et cochez uniquement ceux réellement récupérés." },
  COLLECTED: { label: "Colis collectés", tone: "info", hint: "Colis à bord. Démarrez la livraison dès que vous êtes en route." },
  OUT_FOR_DELIVERY: { label: "En livraison", tone: "info", hint: "Direction le destinataire. Préparez le code de remise à sa présence." },
  FAILED: { label: "Échouée", tone: "danger", hint: "Tentatives de livraison épuisées. Le centre logistique peut reprogrammer ou annuler la mission." },
  COMPLETED: { label: "Terminée", tone: "success", hint: "Remise confirmée par le serveur. Merci pour votre travail !" },
  CANCELLED: { label: "Annulée", tone: "danger", hint: "Cette mission a été annulée par le centre logistique." },
};

export const DRIVER_STATUS: Record<DriverStatus, { label: string; tone: Tone }> = {
  AVAILABLE: { label: "Disponible", tone: "success" },
  UNAVAILABLE: { label: "Indisponible", tone: "neutral" },
  ON_MISSION: { label: "En mission", tone: "info" },
  SUSPENDED: { label: "Suspendu", tone: "danger" },
};

export const VERIFICATION_LABEL: Record<DriverVerificationStatus, string> = {
  PENDING: "Vérification en cours",
  VERIFIED: "Profil vérifié",
  REJECTED: "Vérification refusée",
};

export const VEHICLE_LABEL: Record<VehicleType, string> = {
  PIETON: "À pied",
  VELO: "Vélo",
  MOTO: "Moto",
  VOITURE: "Voiture",
  CAMIONNETTE: "Camionnette",
};

export const PRIORITY_LABEL: Record<0 | 1 | 2, { label: string; tone: Tone }> = {
  0: { label: "Standard", tone: "neutral" },
  1: { label: "Prioritaire", tone: "warning" },
  2: { label: "Urgent", tone: "danger" },
};

export const L_PARCEL_STATE: Record<LogisticsParcelState, string> = {
  PENDING: "En attente",
  READY_FOR_PICKUP: "Prêt au retrait",
  ASSIGNED: "Affecté",
  PICKED_UP: "Collecté",
  IN_TRANSIT: "En transit",
  OUT_FOR_DELIVERY: "En livraison",
  DELIVERED: "Livré",
  DELIVERY_FAILED: "Échec de livraison",
  RETURNING: "En retour",
  RETURNED: "Retourné",
  CANCELLED: "Annulé",
};

export const FAILURE_REASON: Record<FailureReason, string> = {
  RECIPIENT_ABSENT: "Destinataire absent",
  PHONE_UNREACHABLE: "Téléphone injoignable",
  ADDRESS_NOT_FOUND: "Adresse introuvable",
  ADDRESS_INCORRECT: "Adresse incorrecte",
  REFUSED: "Colis refusé",
  DAMAGED_PARCEL: "Colis endommagé",
  MISSING_PARCEL: "Colis manquant",
  SECURITY_ISSUE: "Problème de sécurité",
  VEHICLE_BREAKDOWN: "Panne de véhicule",
  WEATHER: "Météo",
  OTHER: "Autre",
};
export const FAILURE_REASONS: FailureReason[] = [
  "RECIPIENT_ABSENT",
  "PHONE_UNREACHABLE",
  "ADDRESS_NOT_FOUND",
  "ADDRESS_INCORRECT",
  "REFUSED",
  "DAMAGED_PARCEL",
  "MISSING_PARCEL",
  "SECURITY_ISSUE",
  "VEHICLE_BREAKDOWN",
  "WEATHER",
  "OTHER",
];

export const INCIDENT_KIND: Record<IncidentKind, string> = {
  DELIVERY_FAILED: "Échec de livraison",
  PARCEL_DAMAGED: "Colis endommagé",
  PARCEL_MISSING: "Colis manquant",
  SAFETY: "Sécurité",
  ACCESS: "Accès au site",
  OTHER: "Autre",
};
export const INCIDENT_KINDS: IncidentKind[] = ["DELIVERY_FAILED", "PARCEL_DAMAGED", "PARCEL_MISSING", "SAFETY", "ACCESS", "OTHER"];

const EVENT_LABEL: Record<string, string> = {
  CREATE: "Mission créée",
  ASSIGN: "Affectation au livreur",
  ACCEPT: "Mission acceptée",
  REJECT: "Mission refusée",
  ARRIVE_PICKUP: "Arrivée au point de collecte",
  CONFIRM_PICKUP: "Collecte confirmée",
  DEPART: "Départ en livraison",
  DELIVER: "Remise confirmée",
  FAIL: "Échec de livraison signalé",
  RESCHEDULE: "Nouvelle tentative autorisée",
  CANCEL: "Mission annulée",
  INCIDENT: "Incident enregistré",
};

export function missionEventLabel(event: string): string {
  return EVENT_LABEL[event] ?? event;
}

export const ACTOR_LABEL: Record<string, string> = {
  DRIVER: "Livreur",
  OPERATOR: "Centre logistique",
  SYSTEM: "Système",
};
