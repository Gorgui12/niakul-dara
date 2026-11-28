import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Abstraction du transporteur. Le cœur ne connaît aucun transporteur précis : La Poste Sénégal (suivi par API,
 * décision du 10 oct. 2026) s'implémentera derrière cette interface. Le paiement à la livraison n'est PAS
 * disponible au lancement : aucune demande d'expédition ne porte de montant à encaisser.
 */

export const TRACKING_STATUSES = [
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURNED_TO_SENDER",
] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

export interface TrackingEvent {
  /** Identifiant unique de l'événement chez le transporteur (clé de dédoublonnage). */
  carrierEventId: string;
  trackingNumber: string;
  status: TrackingStatus;
  occurredAt: string;
  /** Code de livraison saisi par le coursier auprès du destinataire (si le transporteur le transmet). */
  deliveryCode?: string;
  /** Attestation de livraison fournie par le transporteur (signature, photo…), si disponible. */
  attestation?: { reference: string };
  failureReason?: string;
}

export interface ShipmentRequest {
  reference: string;
  pickupAddress: string;
  deliveryAddress: string;
  recipientName: string;
  recipientPhone: string;
  weightGrams?: number;
}

export class CarrierError extends Error {
  constructor(
    readonly code: "INVALID_SIGNATURE" | "MALFORMED_EVENT",
    message: string,
  ) {
    super(message);
    this.name = "CarrierError";
  }
}

export interface CarrierProvider {
  readonly id: string;
  createShipment(request: ShipmentRequest): Promise<{ trackingNumber: string }>;
  /** Vérifie l'authenticité de la notification puis l'analyse. Lève CarrierError sinon. */
  verifyAndParse(rawBody: string, signature: string | undefined): TrackingEvent;
  /** Historique de suivi interrogé activement (rattrapage des notifications perdues, réconciliation). */
  fetchTracking(trackingNumber: string): Promise<TrackingEvent[]>;
}

export function parseTrackingEvent(rawBody: string): TrackingEvent {
  let data: unknown;
  try {
    data = JSON.parse(rawBody);
  } catch {
    throw new CarrierError("MALFORMED_EVENT", "Corps JSON invalide");
  }
  const e = data as Partial<Record<keyof TrackingEvent, unknown>> | null;
  const ok =
    typeof e === "object" &&
    e !== null &&
    typeof e.carrierEventId === "string" &&
    e.carrierEventId.length > 0 &&
    typeof e.trackingNumber === "string" &&
    e.trackingNumber.length > 0 &&
    typeof e.status === "string" &&
    (TRACKING_STATUSES as readonly string[]).includes(e.status) &&
    typeof e.occurredAt === "string" &&
    (e.deliveryCode === undefined || typeof e.deliveryCode === "string") &&
    (e.failureReason === undefined || typeof e.failureReason === "string");
  if (!ok) throw new CarrierError("MALFORMED_EVENT", "Événement de suivi incomplet ou invalide");
  return e as unknown as TrackingEvent;
}

export function hmacHex(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function signatureMatches(secret: string, body: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = Buffer.from(hmacHex(secret, body), "utf8");
  const given = Buffer.from(signature, "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
