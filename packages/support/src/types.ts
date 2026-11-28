/**
 * Types du centre de support, réclamations et litiges.
 *
 * Ce package ne contient AUCUNE donnée métier propre (ni commande, ni paiement, ni livraison) :
 * un dossier ne conserve que des RÉFÉRENCES vers les objets du noyau (commande, colis, boutique)
 * et son propre historique (messages, événements, décisions). Les faits (état du paiement,
 * historique de livraison…) sont relus à chaque consultation par l'adaptateur HTTP, qui reste
 * la source de vérité. Aucune décision financière n'est exécutée ici : une décision enregistrée
 * n'autorise qu'une procédure d'exécution tracée, distincte de l'enregistrement.
 */

export type TicketType = "REQUEST" | "CLAIM" | "DISPUTE" | "INCIDENT";
export type IssueGroup = "ORDER" | "PAYMENT" | "DELIVERY" | "SELLER" | "ACCOUNT";
export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type ActorKind = "CUSTOMER" | "SELLER" | "STAFF" | "SYSTEM";
export type Visibility = "PUBLIC" | "INTERNAL";

export type TicketStatus =
  | "OPEN" | "TRIAGE" | "ASSIGNED"
  | "WAITING_CUSTOMER" | "WAITING_SELLER" | "WAITING_LOGISTICS"
  | "UNDER_REVIEW" | "ESCALATED" | "RESOLUTION_PROPOSED"
  | "RESOLVED" | "CLOSED" | "REOPENED";

export type SupportErrorCode =
  | "NOT_FOUND" | "FORBIDDEN" | "INVALID_INPUT" | "INVALID_STATE" | "CONFLICT"
  | "ABOVE_AUTHORITY" | "SAME_PERSON" | "NOT_ALLOWED" | "PAYLOAD_TOO_LARGE" | "UNKNOWN";

export interface SupportFailure { readonly ok: false; readonly code: SupportErrorCode; readonly message: string }
export type SupportResult<T> = { readonly ok: true; readonly value: T } | SupportFailure;

export const fail = (code: SupportErrorCode, message: string): SupportFailure => ({ ok: false, code, message });
export const ok = <T>(value: T): { readonly ok: true; readonly value: T } => ({ ok: true, value });

/** Qui parle. `STAFF` = membre du personnel dont les permissions ont été calculées côté serveur. */
export interface Viewer {
  id: string;
  kind: "CUSTOMER" | "SELLER" | "STAFF";
  name: string;
  /** Boutique du vendeur connecté (SELLER uniquement). */
  storeId?: string | null;
  /** Permissions effectives du personnel (jamais déduites du client). */
  permissions?: readonly string[];
}

/** Permissions utilisées par le centre de support (décrites en clair pour éviter les littéraux éparpillés). */
export const SUPPORT_PERMS = {
  view: "claims.view",
  handle: "cases.handle",
  customerData: "orders.customer_data",
  finance: "finance.view",
  articles: "support.articles",
} as const;

export interface Actor { readonly id: string; readonly kind: ActorKind; readonly name: string }

export interface Participant {
  readonly kind: "CUSTOMER" | "SELLER" | "STAFF";
  readonly id: string | null;
  readonly storeId?: string | null;
  readonly name: string;
  readonly addedAt: number;
}

export interface Message {
  readonly id: string;
  readonly author: Actor;
  readonly visibility: Visibility;
  readonly body: string;
  readonly attachmentIds: readonly string[];
  readonly createdAt: number;
}

export type TicketEventKind =
  | "CREATED" | "STATUS_CHANGED" | "PRIORITY_CHANGED" | "ASSIGNED" | "UNASSIGNED"
  | "ESCALATED" | "MESSAGE_ADDED" | "ATTACHMENT_ADDED" | "PARTICIPANT_ADDED"
  | "DECISION_RECORDED" | "DECISION_APPROVED" | "EXECUTION_RECORDED"
  | "CONFIRMED" | "REOPENED" | "WITHDRAWN" | "PROMOTED" | "OPS_CASE_LINKED";

export interface TicketEvent {
  readonly id: string;
  readonly at: number;
  readonly kind: TicketEventKind;
  readonly actor: Actor | null;
  readonly visibility: Visibility;
  /** Libellé court, lisible par les parties concernées (aucune donnée sensible). */
  readonly summary: string;
  readonly data?: Readonly<Record<string, string | number>>;
}

export interface AttachmentMeta {
  readonly id: string;
  readonly messageId: string | null;
  readonly filename: string;
  readonly mime: string;
  readonly size: number;
  /** Empreinte du contenu ; l'algorithme dépend du magasin (voir `digestAlgo`). */
  readonly digest: string;
  readonly digestAlgo: string;
  readonly uploadedBy: Actor;
  readonly at: number;
}

export type DecisionType =
  | "REQUEST_INFO" | "AMICABLE" | "REPLACEMENT" | "RETURN_ACCEPTED"
  | "REFUND_PARTIAL" | "REFUND_FULL" | "REFUSED" | "REDIRECT" | "ESCALATE";

/** Décision de médiation. `execution` décrit l'EXÉCUTION FINANCIÈRE, toujours séparée de la décision. */
export interface Decision {
  readonly id: string;
  readonly type: DecisionType;
  /** Justification lisible, communiquée aux parties. */
  readonly rationale: string;
  /** Éléments examinés (faits vérifiés, déclarations, hypothèses) — notes internes. */
  readonly reviewed: readonly string[];
  /** Montant de remboursement autorisé (0 si aucun). Ne bouge jamais d'argent par lui-même. */
  readonly refundMinor: number;
  readonly currency: string;
  readonly author: Actor;
  readonly at: number;
  /** Seconde approbation exigée (montant au-dessus du seuil ou règle métier). */
  readonly requiresApproval: boolean;
  readonly approval: { readonly by: Actor; readonly at: number } | null;
  /** La partie doit-elle confirmer la résolution proposée ? */
  readonly confirmation: "REQUIRED" | "NONE";
  /**
   * Exécution financière : `MANUAL` tant qu'aucune API de remboursement n'est branchée.
   * `EXECUTED` exige une référence saisie par une personne autorisée : jamais déduit automatiquement.
   */
  readonly execution: {
    readonly mode: "NONE" | "MANUAL";
    readonly status: "NOT_REQUIRED" | "PENDING" | "EXECUTED";
    readonly reference: string | null;
    readonly by: Actor | null;
    readonly at: number | null;
  };
}

export interface ParticipantRef { readonly kind: "CUSTOMER" | "SELLER" | "STAFF"; readonly id: string; readonly name: string }

export interface Ticket {
  readonly id: string;
  readonly type: TicketType;
  readonly category: string;
  readonly group: IssueGroup;
  readonly subject: string;
  readonly description: string;
  readonly status: TicketStatus;
  readonly priority: Priority;
  /** Dossier sensible (sécurité du compte, fraude) : accès restreint aux détenteurs de `orders.customer_data`. */
  readonly sensitive: boolean;
  readonly author: Actor;
  readonly orderId: string | null;
  readonly parcelIds: readonly string[];
  readonly storeId: string | null;
  readonly storeName: string | null;
  readonly participants: Participant[];
  readonly assignee: ParticipantRef | null;
  /** Niveau d'escalade courant et motif du dernier transfert. */
  readonly escalation: { readonly to: string; readonly reason: string; readonly by: Actor; readonly at: number; readonly level: number } | null;
  readonly messages: Message[];
  readonly events: TicketEvent[];
  readonly attachments: AttachmentMeta[];
  readonly decisions: Decision[];
  /** Référence du dossier dans le centre d'opérations (lorsqu'un cas a été ouvert). */
  readonly opsCaseId: string | null;
  /** Référence de la réclamation historique projetée (modèle Claim existant), le cas échéant. */
  readonly legacyClaimId: string | null;
  readonly idempotencyKey: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly firstResponseAt: number | null;
  readonly closedAt: number | null;
  readonly closedReason: string | null;
  readonly reopenCount: number;
  /** Temps d'attente des parties déduits du calcul des échéances (voir `resolutionDeadline`). */
  readonly pausedMs: number;
  readonly waitingSince: number | null;
}

export interface SlaConfig {
  readonly firstResponseMs: Record<Priority, number>;
  readonly resolutionMs: Record<Priority, number>;
  /** Fenêtre pendant laquelle l'auteur peut rouvrir un dossier résolu ou clôturé. */
  readonly reopenWindowMs: number;
  readonly maxReopens: number;
  /** Au-dessus de ce montant, une décision de remboursement exige une seconde personne. */
  readonly fourEyesMinor: number;
  readonly maxAttachmentsPerTicket: number;
  readonly maxAttachmentBytes: number;
  readonly maxMessageChars: number;
  readonly maxDescriptionChars: number;
  /** Fenêtre de dédoublonnage : même auteur, même catégorie, même commande → dossier déjà ouvert. */
  readonly dedupWindowMs: number;
}

const H = 3_600_000;
const D = 24 * H;

export const DEFAULT_SUPPORT_CONFIG: SlaConfig = {
  firstResponseMs: { URGENT: 1 * H, HIGH: 4 * H, NORMAL: 24 * H, LOW: 72 * H },
  resolutionMs: { URGENT: 1 * D, HIGH: 2 * D, NORMAL: 5 * D, LOW: 10 * D },
  reopenWindowMs: 7 * D,
  maxReopens: 1,
  fourEyesMinor: 100_000,
  maxAttachmentsPerTicket: 6,
  maxAttachmentBytes: 300_000,
  maxMessageChars: 4_000,
  maxDescriptionChars: 4_000,
  dedupWindowMs: D,
};

export const STATUS_LABEL: Record<TicketStatus, string> = {
  OPEN: "Nouveau dossier",
  TRIAGE: "En qualification",
  ASSIGNED: "Pris en charge",
  WAITING_CUSTOMER: "En attente de votre réponse",
  WAITING_SELLER: "En attente du vendeur",
  WAITING_LOGISTICS: "Vérification logistique",
  UNDER_REVIEW: "Analyse en cours",
  ESCALATED: "Transmis à un niveau supérieur",
  RESOLUTION_PROPOSED: "Résolution proposée",
  RESOLVED: "Résolution enregistrée",
  CLOSED: "Dossier clôturé",
  REOPENED: "Dossier rouvert",
};

export const PRIORITY_LABEL: Record<Priority, string> = { LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };

export const TYPE_LABEL: Record<TicketType, string> = {
  REQUEST: "Demande de support",
  CLAIM: "Réclamation",
  DISPUTE: "Litige",
  INCIDENT: "Incident opérationnel",
};

/** Statuts considérés comme « ouverts » (un dossier en attente n'est jamais résolu d'office). */
export const OPEN_STATUSES: readonly TicketStatus[] = [
  "OPEN", "TRIAGE", "ASSIGNED", "WAITING_CUSTOMER", "WAITING_SELLER", "WAITING_LOGISTICS",
  "UNDER_REVIEW", "ESCALATED", "RESOLUTION_PROPOSED", "REOPENED",
];
export const isClosedStatus = (s: TicketStatus): boolean => s === "RESOLVED" || s === "CLOSED";
export const isWaitingStatus = (s: TicketStatus): boolean => s === "WAITING_CUSTOMER" || s === "WAITING_SELLER" || s === "WAITING_LOGISTICS";
