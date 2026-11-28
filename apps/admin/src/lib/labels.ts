import type { DecisionType, DriverStatus, FailureReason, IncidentKind, LogisticsDriver, LogisticsParcelState, MissionState, MissionType, Moderation, StaffRole, StoreDecision, StoreStatus, TicketPriority, TicketStatus, TicketType, VehicleType } from "@nakul/api-client";
import type { Tone } from "@nakul/ui";

export const STORE_STATUS: Record<StoreStatus, { label: string; tone: Tone }> = {
  PENDING: { label: "En attente", tone: "warning" }, APPROVED: { label: "Validée", tone: "success" }, SUSPENDED: { label: "Suspendue", tone: "danger" }, REJECTED: { label: "Refusée", tone: "danger" },
};
export const MODERATION: Record<Moderation, { label: string; tone: Tone }> = {
  PENDING: { label: "À modérer", tone: "warning" }, APPROVED: { label: "Approuvé", tone: "success" }, REJECTED: { label: "Rejeté", tone: "danger" },
};
export const DECISION_LABEL: Record<StoreDecision, string> = { APPROVE: "Approuver", REJECT: "Refuser l'inscription", SUSPEND: "Suspendre", REACTIVATE: "Réactiver", REQUEST_INFO: "Demander des informations" };
export const STAFF_LABEL: Record<StaffRole, string> = {
  SUPER_ADMIN: "Super administrateur", OPERATIONS: "Responsable des opérations", CATALOG_MODERATOR: "Modérateur catalogue", FINANCE: "Responsable financier",
  SUPPORT: "Agent de support", LOGISTICS: "Responsable logistique", AUDITOR: "Auditeur (lecture seule)",
};
export const PERMISSION_LABEL: Record<string, string> = {
  "dashboard.view": "Tableau de bord", "sellers.view": "Consulter les vendeurs", "sellers.decide": "Décider sur les vendeurs", "catalog.view": "Consulter le catalogue", "catalog.moderate": "Modérer le catalogue", "catalog.categories": "Gérer les catégories",
  "orders.view": "Consulter les commandes", "orders.customer_data": "Voir les données clients", "orders.escalate": "Escalader une commande", "logistics.view": "Consulter la logistique", "finance.view": "Consulter les finances",
  "claims.view": "Consulter les réclamations", "cases.handle": "Traiter les cas opérationnels", "support.articles": "Gérer les articles d'aide", "audit.view": "Consulter le journal d'audit", "access.view": "Consulter les accès", "access.manage": "Gérer les accès",
};
export const AUDIT_ACTION: Record<string, string> = {
  STORE_APPROVE: "Boutique approuvée", STORE_REJECT: "Inscription refusée", STORE_SUSPEND: "Boutique suspendue", STORE_REACTIVATE: "Boutique réactivée", STORE_REQUEST_INFO: "Informations demandées au vendeur",
  PRODUCT_APPROVED: "Produit approuvé", PRODUCT_REJECTED: "Produit rejeté", ORDER_ESCALATED: "Commande escaladée", STAFF_ROLE_CHANGED: "Rôle de personnel modifié", STAFF_REVOKED: "Accès révoqué", STAFF_RESTORED: "Accès rétabli",
  ACCESS_DENIED: "Accès refusé", CASE_OPENED: "Cas ouvert", CASE_CLAIMED: "Cas pris en charge", CASE_RELEASED: "Cas relâché", CASE_WAITING: "Cas en attente", CASE_RESOLVED: "Cas résolu", CASE_RESOLUTION_PROPOSED: "Résolution proposée",
  CASE_RESOLUTION_APPROVED: "Résolution approuvée", CASE_RESOLUTION_REJECTED: "Résolution refusée", CASE_ESCALATED: "Cas escaladé", CASE_REASSIGNED: "Cas réaffecté",
};
export const auditLabel = (a: string) => AUDIT_ACTION[a] ?? a;

// ───── Logistique du dernier kilomètre ─────
export const MISSION_TYPE_LABEL: Record<MissionType, string> = { DELIVERY: "Livraison", RETURN_PICKUP: "Reprise retour" };
export const MISSION_STATE: Record<MissionState, { label: string; tone: Tone }> = {
  UNASSIGNED: { label: "Non affectée", tone: "warning" }, ASSIGNED: { label: "Affectée", tone: "info" }, ACCEPTED: { label: "Acceptée", tone: "info" },
  AT_PICKUP: { label: "Au point de collecte", tone: "info" }, COLLECTED: { label: "Collectée", tone: "info" }, OUT_FOR_DELIVERY: { label: "En cours de livraison", tone: "info" },
  FAILED: { label: "Échouée", tone: "danger" }, COMPLETED: { label: "Terminée", tone: "success" }, CANCELLED: { label: "Annulée", tone: "danger" },
};
export const L_PARCEL_STATE: Record<LogisticsParcelState, { label: string; tone: Tone }> = {
  PENDING: { label: "En attente", tone: "warning" }, READY_FOR_PICKUP: { label: "Prêt à collecter", tone: "info" }, ASSIGNED: { label: "Affecté", tone: "info" },
  PICKED_UP: { label: "Collecté", tone: "info" }, IN_TRANSIT: { label: "En transit", tone: "info" }, OUT_FOR_DELIVERY: { label: "En cours de livraison", tone: "info" },
  DELIVERED: { label: "Livré", tone: "success" }, DELIVERY_FAILED: { label: "Livraison échouée", tone: "danger" }, RETURNING: { label: "Retour en cours", tone: "warning" },
  RETURNED: { label: "Retourné", tone: "danger" }, CANCELLED: { label: "Annulé", tone: "danger" },
};
export const DRIVER_STATUS: Record<DriverStatus, { label: string; tone: Tone }> = {
  AVAILABLE: { label: "Disponible", tone: "success" }, UNAVAILABLE: { label: "Indisponible", tone: "neutral" },
  ON_MISSION: { label: "En mission", tone: "info" }, SUSPENDED: { label: "Suspendu", tone: "danger" },
};
export const DRIVER_VERIFICATION: Record<LogisticsDriver["verification"], { label: string; tone: Tone }> = {
  PENDING: { label: "Vérification en attente", tone: "warning" }, VERIFIED: { label: "Vérifié", tone: "success" }, REJECTED: { label: "Refusé", tone: "danger" },
};
export const VEHICLE_TYPE: Record<VehicleType, string> = { PIETON: "À pied", VELO: "Vélo", MOTO: "Moto", VOITURE: "Voiture", CAMIONNETTE: "Camionnette" };
export const FAILURE_REASON: Record<FailureReason, string> = {
  RECIPIENT_ABSENT: "Destinataire absent", PHONE_UNREACHABLE: "Téléphone injoignable", ADDRESS_NOT_FOUND: "Adresse introuvable", ADDRESS_INCORRECT: "Adresse incorrecte",
  REFUSED: "Colis refusé", DAMAGED_PARCEL: "Colis endommagé", MISSING_PARCEL: "Colis manquant", SECURITY_ISSUE: "Problème de sécurité",
  VEHICLE_BREAKDOWN: "Panne de véhicule", WEATHER: "Météo", OTHER: "Autre",
};
export const INCIDENT_KIND: Record<IncidentKind, string> = {
  DELIVERY_FAILED: "Échec de livraison", PARCEL_DAMAGED: "Colis endommagé", PARCEL_MISSING: "Colis manquant", SAFETY: "Sécurité", ACCESS: "Accès", OTHER: "Autre",
};

// ───── Centre de support ─────
export const SUPPORT_STATUS: Record<TicketStatus, { label: string; tone: Tone }> = {
  OPEN: { label: "Ouvert", tone: "warning" }, TRIAGE: { label: "Qualification", tone: "info" }, ASSIGNED: { label: "Pris en charge", tone: "info" },
  WAITING_CUSTOMER: { label: "Attente client", tone: "warning" }, WAITING_SELLER: { label: "Attente vendeur", tone: "warning" }, WAITING_LOGISTICS: { label: "Attente logistique", tone: "warning" },
  UNDER_REVIEW: { label: "En analyse", tone: "info" }, ESCALATED: { label: "Escaladé", tone: "danger" }, RESOLUTION_PROPOSED: { label: "Résolution proposée", tone: "info" },
  RESOLVED: { label: "Résolu", tone: "success" }, CLOSED: { label: "Clos", tone: "neutral" }, REOPENED: { label: "Rouvert", tone: "warning" },
};
export const TICKET_PRIORITY: Record<TicketPriority, { label: string; tone: Tone }> = {
  LOW: { label: "Basse", tone: "neutral" }, NORMAL: { label: "Normale", tone: "neutral" }, HIGH: { label: "Haute", tone: "warning" }, URGENT: { label: "Urgente", tone: "danger" },
};
export const TICKET_TYPE: Record<TicketType, string> = { REQUEST: "Demande", CLAIM: "Réclamation", DISPUTE: "Litige", INCIDENT: "Incident" };
export const DECISION_TYPE: Record<DecisionType, string> = {
  NONE: "Aucune action", GESTURE: "Geste commercial", REPLACEMENT: "Remplacement", REPAIR: "Réparation",
  RETURN: "Retour", REFUND_PARTIAL: "Remboursement partiel", REFUND_FULL: "Remboursement total", REJECT: "Rejet de la demande",
};
export const DECISION_EXECUTION: Record<"NOT_REQUIRED" | "PENDING" | "EXECUTED", { label: string; tone: Tone }> = {
  NOT_REQUIRED: { label: "Sans opération financière", tone: "neutral" }, PENDING: { label: "Exécution en attente", tone: "warning" }, EXECUTED: { label: "Exécutée", tone: "success" },
};
