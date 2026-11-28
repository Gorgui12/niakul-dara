import type { DriverStatus, FailureReason, IncidentKind, MissionState, MissionType } from "@nakul/api-client";
import type { Tone } from "@nakul/ui";

export const MISSION_TYPE_LABEL: Record<MissionType, string> = { DELIVERY: "Livraison", RETURN_PICKUP: "Reprise retour" };
export const MISSION_STATE: Record<MissionState, { label: string; tone: Tone; hint: string }> = {
  UNASSIGNED: { label: "Non affectée", tone: "warning", hint: "En attente d'affectation." },
  ASSIGNED: { label: "Affectée", tone: "warning", hint: "Acceptez ou refusez cette mission." },
  ACCEPTED: { label: "Acceptée", tone: "info", hint: "Rendez-vous au point de collecte." },
  AT_PICKUP: { label: "Au point de collecte", tone: "info", hint: "Confirmez les colis collectés." },
  COLLECTED: { label: "Collectée", tone: "info", hint: "Démarrez la livraison." },
  OUT_FOR_DELIVERY: { label: "En cours de livraison", tone: "info", hint: "Livrez le destinataire." },
  FAILED: { label: "Échouée", tone: "danger", hint: "Cette mission est terminée." },
  COMPLETED: { label: "Terminée", tone: "success", hint: "Livraison confirmée." },
  CANCELLED: { label: "Annulée", tone: "danger", hint: "Cette mission a été annulée." },
};
export const DRIVER_STATUS: Record<DriverStatus, { label: string; tone: Tone }> = {
  AVAILABLE: { label: "Disponible", tone: "success" }, UNAVAILABLE: { label: "Indisponible", tone: "neutral" },
  ON_MISSION: { label: "En mission", tone: "info" }, SUSPENDED: { label: "Suspendu", tone: "danger" },
};
export const FAILURE_REASON: Record<FailureReason, string> = {
  RECIPIENT_ABSENT: "Destinataire absent", PHONE_UNREACHABLE: "Téléphone injoignable", ADDRESS_NOT_FOUND: "Adresse introuvable", ADDRESS_INCORRECT: "Adresse incorrecte",
  REFUSED: "Colis refusé", DAMAGED_PARCEL: "Colis endommagé", MISSING_PARCEL: "Colis manquant", SECURITY_ISSUE: "Problème de sécurité",
  VEHICLE_BREAKDOWN: "Panne de véhicule", WEATHER: "Météo", OTHER: "Autre",
};
export const FAILURE_REASONS: FailureReason[] = ["RECIPIENT_ABSENT", "PHONE_UNREACHABLE", "ADDRESS_NOT_FOUND", "ADDRESS_INCORRECT", "REFUSED", "DAMAGED_PARCEL", "MISSING_PARCEL", "SECURITY_ISSUE", "VEHICLE_BREAKDOWN", "WEATHER", "OTHER"];
export const INCIDENT_KIND: Record<IncidentKind, string> = {
  DELIVERY_FAILED: "Échec de livraison", PARCEL_DAMAGED: "Colis endommagé", PARCEL_MISSING: "Colis manquant", SAFETY: "Sécurité", ACCESS: "Accès", OTHER: "Autre",
};
export const INCIDENT_KINDS: IncidentKind[] = ["DELIVERY_FAILED", "PARCEL_DAMAGED", "PARCEL_MISSING", "SAFETY", "ACCESS", "OTHER"];
