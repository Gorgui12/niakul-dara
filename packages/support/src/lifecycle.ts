import type { IssueCategory } from "./categories.js";
import {
  fail, ok, isClosedStatus, type ActorKind, type Priority, type SlaConfig, type SupportResult, type Ticket, type TicketStatus,
} from "./types.js";

/**
 * Cycle de vie des dossiers.
 *
 * Toute modification de statut passe par une ACTION NOMMÉE, jamais par une écriture directe.
 * La table ci-dessous est la seule autorité : elle fixe pour chaque action les statuts de
 * départ, le statut d'arrivée, qui a le droit de la déclencher et ce qu'elle exige (motif,
 * message). Le centre de support l'applique ; aucune interface ne peut la contourner.
 */

export type TicketAction =
  | "START_TRIAGE" | "ASSIGN" | "UNASSIGN"
  | "REQUEST_CUSTOMER" | "REQUEST_SELLER" | "REQUEST_LOGISTICS"
  | "START_REVIEW" | "PARTY_REPLIED"
  | "PROPOSE_RESOLUTION" | "CONFIRM" | "RESOLVE" | "CLOSE"
  | "ESCALATE" | "REOPEN" | "WITHDRAW";

export interface TransitionSpec {
  readonly label: string;
  readonly from: readonly TicketStatus[];
  readonly to: TicketStatus;
  readonly actors: readonly ActorKind[];
  /** Un message public est-il obligatoire (le partenaire doit être informé) ? */
  readonly requireMessage: boolean;
  /** Un motif est-il obligatoire (journalisé, non publié) ? */
  readonly requireReason: boolean;
}

const T = (
  label: string, from: TicketStatus[], to: TicketStatus, actors: ActorKind[],
  opts: { requireMessage?: boolean; requireReason?: boolean } = {},
): TransitionSpec => ({ label, from, to, actors, requireMessage: opts.requireMessage ?? false, requireReason: opts.requireReason ?? false });

const IN_PROGRESS: TicketStatus[] = ["OPEN", "TRIAGE", "ASSIGNED", "WAITING_CUSTOMER", "WAITING_SELLER", "WAITING_LOGISTICS", "UNDER_REVIEW", "ESCALATED", "REOPENED", "RESOLUTION_PROPOSED"];

export const TRANSITIONS: Record<TicketAction, TransitionSpec> = {
  START_TRIAGE: T("Qualifier le dossier", ["OPEN", "REOPENED"], "TRIAGE", ["STAFF"]),
  ASSIGN: T("Prendre en charge", IN_PROGRESS.filter((s) => s !== "ASSIGNED"), "ASSIGNED", ["STAFF"]),
  UNASSIGN: T("Retirer du suivi", ["ASSIGNED"], "TRIAGE", ["STAFF"]),
  REQUEST_CUSTOMER: T("Demander une précision au client", IN_PROGRESS, "WAITING_CUSTOMER", ["STAFF"], { requireMessage: true }),
  REQUEST_SELLER: T("Demander une réponse au vendeur", IN_PROGRESS, "WAITING_SELLER", ["STAFF"], { requireMessage: true }),
  REQUEST_LOGISTICS: T("Vérification auprès de la logistique", IN_PROGRESS, "WAITING_LOGISTICS", ["STAFF", "SELLER"], { requireMessage: true }),
  START_REVIEW: T("Passer en analyse", IN_PROGRESS.filter((s) => s !== "UNDER_REVIEW"), "UNDER_REVIEW", ["STAFF"]),
  PARTY_REPLIED: T("Réponse d'une partie", ["WAITING_CUSTOMER", "WAITING_SELLER", "WAITING_LOGISTICS"], "ASSIGNED", ["CUSTOMER", "SELLER"]),
  PROPOSE_RESOLUTION: T("Proposer une résolution", IN_PROGRESS, "RESOLUTION_PROPOSED", ["STAFF"], { requireMessage: true }),
  CONFIRM: T("Confirmer la résolution", ["RESOLUTION_PROPOSED", "ASSIGNED", "UNDER_REVIEW"], "RESOLVED", ["CUSTOMER", "STAFF"], { requireMessage: true }),
  RESOLVE: T("Enregistrer la résolution", IN_PROGRESS, "RESOLVED", ["STAFF"], { requireMessage: true }),
  CLOSE: T("Clôturer le dossier", ["RESOLVED"], "CLOSED", ["STAFF"]),
  ESCALATE: T("Escalader", IN_PROGRESS, "ESCALATED", ["STAFF", "SELLER"], { requireReason: true }),
  REOPEN: T("Rouvrir le dossier", ["RESOLVED", "CLOSED"], "REOPENED", ["CUSTOMER", "STAFF"], { requireReason: true }),
  WITHDRAW: T("Retirer la demande", IN_PROGRESS.filter((s) => s !== "RESOLVED"), "CLOSED", ["CUSTOMER"], { requireReason: true }),
};

export interface TransitionCheck {
  readonly allowed: boolean;
  readonly reason?: string;
}

/** Vérifie qu'une action est jouable, du point de vue du statut ET du type d'acteur. */
export const checkTransition = (action: TicketAction, status: TicketStatus, actorKind: ActorKind): TransitionCheck => {
  const spec = TRANSITIONS[action];
  if (!spec.from.includes(status)) return { allowed: false, reason: `Action « ${spec.label} » impossible depuis le statut ${status}.` };
  if (!spec.actors.includes(actorKind)) return { allowed: false, reason: `Action « ${spec.label} » non autorisée pour ce profil.` };
  return { allowed: true };
};

/** Actions qu'un acteur peut déclencher depuis un statut donné (sert à construire les interfaces). */
export const actionsFor = (status: TicketStatus, actorKind: ActorKind): TicketAction[] =>
  (Object.keys(TRANSITIONS) as TicketAction[]).filter((a) => checkTransition(a, status, actorKind).allowed);

/** Applique une transition validée et renvoie le nouveau statut + les informations de suivi. */
export interface TransitionOutcome {
  readonly status: TicketStatus;
  readonly closedAt: number | null;
  readonly closedReason: string | null;
  readonly waitingSince: number | null;
  readonly pausedMs: number;
}

export const applyTransition = (
  action: TicketAction, current: Ticket, actorKind: ActorKind, now: number,
): SupportResult<TransitionOutcome> => {
  const check = checkTransition(action, current.status, actorKind);
  if (!check.allowed) return fail("INVALID_STATE", check.reason ?? "Transition impossible.");
  const next = TRANSITIONS[action].to;

  // Suspension d'horloge : le temps passé à attendre une partie ne compte pas dans le SLA.
  let pausedMs = current.pausedMs;
  if (current.waitingSince !== null) pausedMs += Math.max(0, now - current.waitingSince);
  const becomesWaiting = next === "WAITING_CUSTOMER" || next === "WAITING_SELLER" || next === "WAITING_LOGISTICS";

  const closes = next === "CLOSED";
  return ok({
    status: next,
    closedAt: becomesWaiting ? null : closes ? now : isClosedStatus(next) ? current.closedAt : null,
    closedReason: action === "WITHDRAW" ? "WITHDRAWN" : closes ? "CLOSED" : action === "RESOLVE" ? "RESOLVED" : current.closedReason,
    waitingSince: becomesWaiting ? now : null,
    pausedMs,
  });
};

// ────────────────────────────────────────────────────────────────────────────
// Priorité
// ────────────────────────────────────────────────────────────────────────────

const ORDER: Priority[] = ["LOW", "NORMAL", "HIGH", "URGENT"];
export const maxPriority = (a: Priority, b: Priority): Priority => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);
export const atLeast = (p: Priority, floor: Priority): Priority => maxPriority(p, floor);

/**
 * Priorité effective d'un dossier : part de la priorité de la catégorie, puis la relève
 * selon des faits objectifs (montant en jeu, signalement sensible). Aucune pondération
 * opaque : chaque élévation est explicable.
 */
export interface PriorityContext {
  readonly category: IssueCategory;
  /** Montant en jeu (remboursement contesté, débit en double…), en centimes. */
  readonly amountMinor?: number;
  /** Le dossier touche la sécurité (accès, fraude) : plancher URGENT. */
  readonly securitySensitive?: boolean;
}
export const resolvePriority = (ctx: PriorityContext, cfg: SlaConfig): Priority => {
  let p = ctx.category.priority;
  if (ctx.securitySensitive || ctx.category.sensitive) p = atLeast(p, "URGENT");
  else if (typeof ctx.amountMinor === "number" && ctx.amountMinor >= cfg.fourEyesMinor) p = atLeast(p, "HIGH");
  return p;
};

// ────────────────────────────────────────────────────────────────────────────
// Échéances (SLA)
// ────────────────────────────────────────────────────────────────────────────

export interface Deadlines {
  readonly firstResponseDueAt: number;
  readonly resolutionDueAt: number;
  /** temps restant ; négatif si l'échéance est passée. `null` lorsque déjà satisfaite. */
  readonly firstResponseRemainingMs: number | null;
  readonly resolutionRemainingMs: number;
  readonly firstResponseBreached: boolean;
  readonly resolutionBreached: boolean;
}

/** Conversion des minutes de la spec produit en échéances concrètes. */
export const deadlinesFor = (ticket: Ticket, cfg: SlaConfig, now: number): Deadlines => {
  const firstResponseDueAt = ticket.createdAt + cfg.firstResponseMs[ticket.priority];
  // Attente en cours incluse : l'horloge est suspendue tant qu'une partie doit répondre.
  const liveWait = ticket.waitingSince !== null ? Math.max(0, now - ticket.waitingSince) : 0;
  const pausedMs = ticket.pausedMs + liveWait;
  const resolutionDueAt = ticket.createdAt + cfg.resolutionMs[ticket.priority] + pausedMs;
  const firstResponseRemainingMs = ticket.firstResponseAt === null ? firstResponseDueAt - now : null;
  const resolutionRemainingMs = resolutionDueAt - now;
  return {
    firstResponseDueAt,
    resolutionDueAt,
    firstResponseRemainingMs,
    resolutionRemainingMs,
    firstResponseBreached: ticket.firstResponseAt === null && now > firstResponseDueAt,
    resolutionBreached: !isClosedStatus(ticket.status) && resolutionRemainingMs < 0,
  };
};

export const canReopen = (ticket: Ticket, cfg: SlaConfig, now: number): SupportResult<true> => {
  if (!isClosedStatus(ticket.status)) return fail("CONFLICT", "Le dossier n'est pas clos.");
  if (ticket.reopenCount >= cfg.maxReopens) return fail("CONFLICT", "Ce dossier a déjà été rouvert le nombre maximum de fois.");
  const ref = ticket.closedAt ?? ticket.updatedAt;
  if (now - ref > cfg.reopenWindowMs) return fail("CONFLICT", "Le délai de réouverture est dépassé.");
  return ok(true);
};
