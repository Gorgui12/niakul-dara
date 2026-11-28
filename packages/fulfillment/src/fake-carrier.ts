import {
  type CarrierProvider,
  CarrierError,
  type ShipmentRequest,
  type TrackingEvent,
  hmacHex,
  parseTrackingEvent,
  signatureMatches,
} from "./carrier.js";

/** Faux transporteur HMAC pour les tests. Ne représente aucun vrai transporteur. */
export class FakeCarrier implements CarrierProvider {
  readonly id = "fake-carrier";
  readonly createdRequests: ShipmentRequest[] = [];
  private counter = 0;
  private readonly tracking = new Map<string, TrackingEvent[]>();

  constructor(private readonly secret = "carrier-secret") {}

  async createShipment(request: ShipmentRequest): Promise<{ trackingNumber: string }> {
    this.createdRequests.push(request);
    this.counter += 1;
    return { trackingNumber: `FK${String(this.counter).padStart(6, "0")}` };
  }

  verifyAndParse(rawBody: string, signature: string | undefined): TrackingEvent {
    if (!signatureMatches(this.secret, rawBody, signature)) {
      throw new CarrierError("INVALID_SIGNATURE", "Signature invalide");
    }
    return parseTrackingEvent(rawBody);
  }

  async fetchTracking(trackingNumber: string): Promise<TrackingEvent[]> {
    return [...(this.tracking.get(trackingNumber) ?? [])];
  }

  setTracking(trackingNumber: string, events: TrackingEvent[]): void {
    this.tracking.set(trackingNumber, events);
  }

  signedEvent(event: TrackingEvent): { body: string; signature: string } {
    const body = JSON.stringify(event);
    return { body, signature: hmacHex(this.secret, body) };
  }

  signRaw(body: string): string {
    return hmacHex(this.secret, body);
  }
}
