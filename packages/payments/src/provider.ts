import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Abstraction du prestataire de paiement (PSP). Le cœur ne connaît aucun prestataire précis :
 * Wave, Orange Money, carte… s'implémentent derrière cette interface (choix juridique encore ouvert).
 */

export type ProviderEventType = "payment.succeeded" | "payment.failed" | "payment.refunded" | "payment.disputed";

export interface ProviderEvent {
  /** Identifiant unique de l'événement chez le prestataire (clé de dédoublonnage). */
  providerEventId: string;
  type: ProviderEventType;
  providerReference: string;
  /** Montant en unité mineure (succès : montant payé ; remboursement : montant remboursé). */
  amount: number;
  currency: string;
  /** Numéro de séquence croissant par paiement, pour ordonner les événements reçus en désordre. */
  sequence: number;
  occurredAt: string;
}

export type ProviderStatus =
  | { state: "PENDING" }
  | { state: "FAILED" }
  | { state: "SUCCEEDED"; amount: number; currency: string };

export class ProviderError extends Error {
  constructor(
    readonly code: "INVALID_SIGNATURE" | "MALFORMED_EVENT",
    message: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface PaymentProvider {
  readonly id: string;
  /**
   * Vrai si l'authentification des notifications est faible (ex. secret statique non lié au corps du message).
   * Toute notification doit alors être CONFIRMÉE par interrogation directe de l'API du prestataire avant d'être appliquée.
   */
  readonly requiresApiConfirmation?: boolean;
  /** Vérifie la signature sur le corps BRUT puis analyse l'événement. Lève ProviderError sinon. */
  verifyAndParse(rawBody: string, signature: string | undefined): ProviderEvent;
  /** Interrogation active du prestataire (utilisée avant d'expirer un paiement en attente). */
  fetchStatus(providerReference: string): Promise<ProviderStatus>;
}

/**
 * Initiation d'un paiement chez le prestataire (ex. création d'une demande Wave/Orange Money et redirection
 * vers sa page de paiement). Séparée de {@link PaymentProvider} : le faux prestataire de développement n'a pas
 * à l'implémenter, et le cœur n'a pas besoin de connaître les particularités d'un PSP pour encaisser.
 */
export interface InitiatePaymentInput {
  /** Montant en unité mineure (XOF : entier sans décimale). */
  amount: number;
  currency: string;
  /** Référence interne (traçabilité). Le prestataire peut renvoyer sa propre référence à la place. */
  reference: string;
  description: string;
  customer: { name: string; email: string; phone?: string };
  /** URL de retour de l'acheteur après paiement (succès ou annulation). */
  returnUrl: string;
}

export interface InitiatePaymentResult {
  /** URL vers laquelle rediriger l'acheteur. */
  paymentUrl: string;
  /** Référence du prestataire à utiliser pour le rapprochement des notifications (ex. transaction_id). */
  providerTransactionId: string;
}

export interface PaymentInitiator {
  initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult>;
}

const EVENT_TYPES: readonly ProviderEventType[] = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "payment.disputed",
];

export function parseProviderEvent(rawBody: string): ProviderEvent {
  let data: unknown;
  try {
    data = JSON.parse(rawBody);
  } catch {
    throw new ProviderError("MALFORMED_EVENT", "Corps JSON invalide");
  }
  const e = data as Partial<Record<keyof ProviderEvent, unknown>>;
  const ok =
    typeof e === "object" &&
    e !== null &&
    typeof e.providerEventId === "string" &&
    e.providerEventId.length > 0 &&
    typeof e.type === "string" &&
    (EVENT_TYPES as readonly string[]).includes(e.type) &&
    typeof e.providerReference === "string" &&
    typeof e.amount === "number" &&
    Number.isSafeInteger(e.amount) &&
    e.amount >= 0 &&
    typeof e.currency === "string" &&
    typeof e.sequence === "number" &&
    Number.isInteger(e.sequence) &&
    typeof e.occurredAt === "string";
  if (!ok) throw new ProviderError("MALFORMED_EVENT", "Événement incomplet ou invalide");
  return e as unknown as ProviderEvent;
}

export function hmacHex(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** Comparaison à temps constant. */
export function signatureMatches(secret: string, body: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = Buffer.from(hmacHex(secret, body), "utf8");
  const given = Buffer.from(signature, "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
