import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { type Actor, type Proof, type SellerOrderEvent, type SellerOrderState, transition } from "@nakul/domain";
import { type CarrierProvider, CarrierError, type ShipmentRequest, type TrackingEvent } from "./carrier.js";

/**
 * Expéditions et suivi automatisé par API (Blueprint, Partie 2 §3.1, §3.5).
 * Les événements du transporteur pilotent la machine à états de la sous-commande vendeur :
 * dédoublonnés, tolérants au désordre (rattrapage des étapes manquées), et jamais « livré » sans preuve.
 * Implémentation en mémoire ; en base, la mise à jour de l'état de la commande et l'enregistrement de
 * l'événement doivent se faire dans la même transaction.
 */

/**
 * Politique de preuve de livraison :
 * - CODE_REQUIRED (défaut, le plus strict) : le code de livraison remis à l'acheteur doit être transmis et valide ;
 * - CARRIER_ATTESTATION : une attestation du transporteur est aussi acceptée (à n'activer que si La Poste
 *   fournit une preuve exploitable — capacité encore à confirmer).
 */
export type DeliveryProofPolicy = "CODE_REQUIRED" | "CARRIER_ATTESTATION";

export interface Shipment {
  id: string;
  sellerOrderId: string;
  carrierId: string;
  trackingNumber: string;
  /** Miroir de l'état de la sous-commande vendeur (source de vérité en base dans l'implémentation réelle). */
  orderState: SellerOrderState;
  /** Empreinte du code de livraison : le code en clair n'est jamais conservé. */
  deliveryCodeHash: string;
  failedAttempts: number;
  maxAttempts: number;
}

export interface StateChange {
  type: "STATE_CHANGED";
  shipmentId: string;
  sellerOrderId: string;
  from: SellerOrderState;
  to: SellerOrderState;
  event: SellerOrderEvent;
}

export type ShipmentAnomalyKind =
  | "UNKNOWN_SHIPMENT"
  | "DELIVERY_PROOF_MISSING"
  | "DELIVERY_CODE_INVALID"
  | "CONFLICTING_TRACKING"
  | "TRANSITION_REFUSED";

export interface ShipmentAnomaly {
  id: string;
  kind: ShipmentAnomalyKind;
  shipmentId?: string;
  carrierEventId: string;
  detail: string;
  status: "OPEN";
}

export type TrackingOutcome =
  | { status: "REJECTED"; code: "INVALID_SIGNATURE" | "MALFORMED_EVENT" }
  | { status: "DUPLICATE" }
  | { status: "IGNORED"; reason: string }
  | { status: "ANOMALY"; anomaly: ShipmentAnomaly; effects: readonly StateChange[] }
  | { status: "APPLIED"; effects: readonly StateChange[] };

export interface CreateShipmentInput {
  shipmentId: string;
  sellerOrderId: string;
  /** État de la sous-commande : doit être READY_FOR_PICKUP. */
  orderState: SellerOrderState;
  request: ShipmentRequest;
}

export interface ShipmentServiceOptions {
  maxAttempts?: number;
  deliveryProofPolicy?: DeliveryProofPolicy;
  /** Générateur du code de livraison (injecté pour les tests). */
  generateCode?: () => string;
}

const CHAIN = ["PICKUP_ASSIGNED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const OUT_FOR_DELIVERY_INDEX = 3;

const STEP: Partial<Record<SellerOrderState, { event: SellerOrderEvent; actor: Actor; proofs: Proof[] }>> = {
  // Tout événement du transporteur vaut scan de collecte : il est la trace de la prise en charge.
  PICKUP_ASSIGNED: { event: "PICKUP_DONE", actor: "CARRIER", proofs: ["CARRIER_SCAN"] },
  PICKED_UP: { event: "ENTER_TRANSIT", actor: "SYSTEM", proofs: [] },
  IN_TRANSIT: { event: "OUT_FOR_DELIVERY", actor: "SYSTEM", proofs: [] },
};

function hashCode(shipmentId: string, code: string): string {
  return createHash("sha256").update(`${shipmentId}:${code}`).digest("hex");
}

function defaultCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export class ShipmentService {
  private readonly shipments = new Map<string, Shipment>();
  private readonly byTracking = new Map<string, string>();
  private readonly processed = new Set<string>();
  private readonly anomalyList: ShipmentAnomaly[] = [];
  private readonly creating = new Map<string, Promise<unknown>>();
  private readonly maxAttempts: number;
  private readonly policy: DeliveryProofPolicy;
  private readonly generateCode: () => string;

  constructor(
    private readonly carrier: CarrierProvider,
    options: ShipmentServiceOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 2;
    this.policy = options.deliveryProofPolicy ?? "CODE_REQUIRED";
    this.generateCode = options.generateCode ?? defaultCode;
  }

  /**
   * Crée l'expédition chez le transporteur et affecte l'enlèvement. Idempotent par shipmentId.
   * Renvoie le code de livraison EN CLAIR une seule fois (à transmettre à l'acheteur) ; un rejeu renvoie null.
   */
  async create(
    input: CreateShipmentInput,
  ): Promise<{ shipment: Readonly<Shipment>; deliveryCode: string | null; effects: readonly StateChange[] }> {
    const existing = this.shipments.get(input.shipmentId);
    if (existing) return { shipment: existing, deliveryCode: null, effects: [] };
    const inFlight = this.creating.get(input.shipmentId);
    if (inFlight) {
      await inFlight;
      return { shipment: this.shipments.get(input.shipmentId)!, deliveryCode: null, effects: [] };
    }
    const work = this.doCreate(input);
    this.creating.set(input.shipmentId, work);
    try {
      return await work;
    } finally {
      this.creating.delete(input.shipmentId);
    }
  }

  get(shipmentId: string): Readonly<Shipment> | undefined {
    return this.shipments.get(shipmentId);
  }

  anomalies(): readonly ShipmentAnomaly[] {
    return this.anomalyList;
  }

  /** Point d'entrée des notifications du transporteur. */
  handleTracking(rawBody: string, signature: string | undefined): TrackingOutcome {
    let event: TrackingEvent;
    try {
      event = this.carrier.verifyAndParse(rawBody, signature);
    } catch (e) {
      if (e instanceof CarrierError) return { status: "REJECTED", code: e.code };
      throw e;
    }
    return this.apply(event);
  }

  /** Rattrapage actif : rejoue l'historique du transporteur (déjà vu = ignoré, désordre = trié par date). */
  async sync(shipmentId: string): Promise<TrackingOutcome[]> {
    const shipment = this.shipments.get(shipmentId);
    if (!shipment) throw new Error(`Expédition inconnue : ${shipmentId}`);
    const events = await this.carrier.fetchTracking(shipment.trackingNumber);
    events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    return events.map((e) => this.apply(e));
  }

  // ───────────────────────────── interne ─────────────────────────────

  private async doCreate(input: CreateShipmentInput) {
    if (input.orderState !== "READY_FOR_PICKUP") {
      throw new Error(`Expédition impossible depuis l'état ${input.orderState}`);
    }
    const { trackingNumber } = await this.carrier.createShipment(input.request);
    const code = this.generateCode();
    const shipment: Shipment = {
      id: input.shipmentId,
      sellerOrderId: input.sellerOrderId,
      carrierId: this.carrier.id,
      trackingNumber,
      orderState: input.orderState,
      deliveryCodeHash: hashCode(input.shipmentId, code),
      failedAttempts: 0,
      maxAttempts: this.maxAttempts,
    };
    const effects: StateChange[] = [];
    const error = this.move(shipment, "ASSIGN_PICKUP", "SYSTEM", [], effects);
    if (error) throw new Error(error);
    this.shipments.set(shipment.id, shipment);
    this.byTracking.set(trackingNumber, shipment.id);
    return { shipment, deliveryCode: code, effects };
  }

  private apply(event: TrackingEvent): TrackingOutcome {
    const shipmentId = this.byTracking.get(event.trackingNumber);
    const shipment = shipmentId ? this.shipments.get(shipmentId) : undefined;
    if (!shipment) {
      return this.anomaly("UNKNOWN_SHIPMENT", `Numéro de suivi inconnu : ${event.trackingNumber}`, undefined, event, []);
    }
    if (this.processed.has(event.carrierEventId)) return { status: "DUPLICATE" };
    this.processed.add(event.carrierEventId);

    const effects: StateChange[] = [];
    const state = shipment.orderState;

    switch (event.status) {
      case "PICKED_UP":
      case "IN_TRANSIT":
      case "OUT_FOR_DELIVERY": {
        if (state === "DELIVERY_FAILED" && event.status === "OUT_FOR_DELIVERY") {
          return this.finish(shipment, event, effects, this.move(shipment, "RESCHEDULE", "SYSTEM", [], effects));
        }
        const target = event.status === "PICKED_UP" ? 1 : event.status === "IN_TRANSIT" ? 2 : OUT_FOR_DELIVERY_INDEX;
        const idx = CHAIN.indexOf(state as (typeof CHAIN)[number]);
        if (idx < 0 || idx >= target) return { status: "IGNORED", reason: `Événement périmé (${event.status} alors que ${state})` };
        return this.finish(shipment, event, effects, this.advanceTo(shipment, target, effects));
      }

      case "DELIVERED": {
        if (state === "DELIVERED") return { status: "IGNORED", reason: "Livraison déjà confirmée" };
        if (state === "RETURN_TO_SELLER") {
          return this.anomaly("CONFLICTING_TRACKING", "Livraison annoncée après retour au vendeur", shipment, event, effects);
        }
        const err = this.toOutForDelivery(shipment, effects);
        if (err) return this.finish(shipment, event, effects, err);
        return this.deliver(shipment, event, effects);
      }

      case "DELIVERY_FAILED": {
        if (state === "DELIVERY_FAILED" || state === "DELIVERED" || state === "RETURN_TO_SELLER") {
          return { status: "IGNORED", reason: `Échec sans effet depuis ${state}` };
        }
        const err = this.toOutForDelivery(shipment, effects);
        if (err) return this.finish(shipment, event, effects, err);
        const failErr = this.move(shipment, "DELIVERY_FAILED", "CARRIER", ["REASON"], effects);
        if (failErr) return this.finish(shipment, event, effects, failErr);
        shipment.failedAttempts += 1;
        if (shipment.failedAttempts >= shipment.maxAttempts) {
          return this.finish(shipment, event, effects, this.move(shipment, "RETURN_TO_SELLER", "SYSTEM", [], effects));
        }
        return { status: "APPLIED", effects };
      }

      case "RETURNED_TO_SENDER": {
        if (state === "RETURN_TO_SELLER") return { status: "IGNORED", reason: "Retour déjà enregistré" };
        if (state !== "DELIVERY_FAILED") {
          return this.anomaly("CONFLICTING_TRACKING", `Retour annoncé alors que la commande est ${state}`, shipment, event, effects);
        }
        return this.finish(shipment, event, effects, this.move(shipment, "RETURN_TO_SELLER", "SYSTEM", [], effects));
      }
    }
  }

  private deliver(shipment: Shipment, event: TrackingEvent, effects: StateChange[]): TrackingOutcome {
    const proofs: Proof[] = [];
    if (event.deliveryCode !== undefined) {
      if (!this.codeMatches(shipment, event.deliveryCode)) {
        return this.anomaly("DELIVERY_CODE_INVALID", "Code de livraison transmis par le transporteur incorrect", shipment, event, effects);
      }
      proofs.push("DELIVERY_CODE");
    } else if (this.policy === "CARRIER_ATTESTATION" && event.attestation) {
      proofs.push("CARRIER_ATTESTATION");
    } else {
      return this.anomaly(
        "DELIVERY_PROOF_MISSING",
        "Livraison annoncée sans preuve acceptable : commande NON marquée livrée, vérification humaine requise",
        shipment,
        event,
        effects,
      );
    }
    return this.finish(shipment, event, effects, this.move(shipment, "DELIVERY_CONFIRMED", "CARRIER", proofs, effects));
  }

  private codeMatches(shipment: Shipment, code: string): boolean {
    const expected = Buffer.from(shipment.deliveryCodeHash, "utf8");
    const given = Buffer.from(hashCode(shipment.id, code), "utf8");
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private advanceTo(shipment: Shipment, target: number, effects: StateChange[]): string | null {
    for (;;) {
      const idx = CHAIN.indexOf(shipment.orderState as (typeof CHAIN)[number]);
      if (idx < 0) return `État ${shipment.orderState} hors du parcours de livraison`;
      if (idx >= target) return null;
      const step = STEP[shipment.orderState];
      if (!step) return `Aucune étape depuis ${shipment.orderState}`;
      const err = this.move(shipment, step.event, step.actor, step.proofs, effects);
      if (err) return err;
    }
  }

  private toOutForDelivery(shipment: Shipment, effects: StateChange[]): string | null {
    if (shipment.orderState === "DELIVERY_FAILED") return this.move(shipment, "RESCHEDULE", "SYSTEM", [], effects);
    return this.advanceTo(shipment, OUT_FOR_DELIVERY_INDEX, effects);
  }

  private move(
    shipment: Shipment,
    event: SellerOrderEvent,
    actor: Actor,
    proofs: Proof[],
    effects: StateChange[],
  ): string | null {
    const result = transition({ from: shipment.orderState, event, actor, proofs });
    if (!result.ok) return result.message;
    effects.push({
      type: "STATE_CHANGED",
      shipmentId: shipment.id,
      sellerOrderId: shipment.sellerOrderId,
      from: shipment.orderState,
      to: result.to,
      event,
    });
    shipment.orderState = result.to;
    return null;
  }

  private finish(shipment: Shipment, event: TrackingEvent, effects: StateChange[], error: string | null): TrackingOutcome {
    if (error) return this.anomaly("TRANSITION_REFUSED", error, shipment, event, effects);
    return { status: "APPLIED", effects };
  }

  private anomaly(
    kind: ShipmentAnomalyKind,
    detail: string,
    shipment: Shipment | undefined,
    event: TrackingEvent,
    effects: readonly StateChange[],
  ): TrackingOutcome {
    const anomaly: ShipmentAnomaly = {
      id: `ship_anomaly_${this.anomalyList.length + 1}`,
      kind,
      carrierEventId: event.carrierEventId,
      detail,
      status: "OPEN",
      ...(shipment ? { shipmentId: shipment.id } : {}),
    };
    this.anomalyList.push(anomaly);
    return { status: "ANOMALY", anomaly, effects };
  }
}
