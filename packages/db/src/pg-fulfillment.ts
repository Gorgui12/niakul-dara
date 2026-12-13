import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { type Actor, type Proof, type SellerOrderEvent, type SellerOrderState, transition } from "@nakul/domain";
import {
  type CarrierProvider,
  CarrierError,
  type DeliveryProofPolicy,
  type Shipment,
  type ShipmentAnomaly,
  type ShipmentAnomalyKind,
  type ShipmentServiceOptions,
  type StateChange,
  type TrackingEvent,
  type TrackingOutcome,
  type CreateShipmentInput,
} from "@nakul/fulfillment";
import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

const CHAIN = ["PICKUP_ASSIGNED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const OUT_FOR_DELIVERY_INDEX = 3;

const STEP: Partial<Record<SellerOrderState, { event: SellerOrderEvent; actor: Actor; proofs: Proof[] }>> = {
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

function move(shipment: Shipment, event: SellerOrderEvent, actor: Actor, proofs: Proof[], effects: StateChange[]): string | null {
  const result = transition({ from: shipment.orderState, event, actor, proofs });
  if (!result.ok) return result.message;
  effects.push({ type: "STATE_CHANGED", shipmentId: shipment.id, sellerOrderId: shipment.sellerOrderId, from: shipment.orderState, to: result.to, event });
  shipment.orderState = result.to;
  return null;
}

function advanceTo(shipment: Shipment, target: number, effects: StateChange[]): string | null {
  for (;;) {
    const idx = CHAIN.indexOf(shipment.orderState as (typeof CHAIN)[number]);
    if (idx < 0) return `État ${shipment.orderState} hors du parcours de livraison`;
    if (idx >= target) return null;
    const step = STEP[shipment.orderState];
    if (!step) return `Aucune étape depuis ${shipment.orderState}`;
    const err = move(shipment, step.event, step.actor, step.proofs, effects);
    if (err) return err;
  }
}

function toOutForDelivery(shipment: Shipment, effects: StateChange[]): string | null {
  if (shipment.orderState === "DELIVERY_FAILED") return move(shipment, "RESCHEDULE", "SYSTEM", [], effects);
  return advanceTo(shipment, OUT_FOR_DELIVERY_INDEX, effects);
}

function codeMatches(shipment: Shipment, code: string): boolean {
  const expected = Buffer.from(shipment.deliveryCodeHash, "utf8");
  const given = Buffer.from(hashCode(shipment.id, code), "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

interface ShipmentRow {
  id: string;
  seller_order_id: string;
  carrier_id: string;
  tracking_number: string;
  order_state: SellerOrderState;
  delivery_code_hash: string;
  failed_attempts: number;
  max_attempts: number;
}

function toShipment(row: ShipmentRow): Shipment {
  return {
    id: row.id,
    sellerOrderId: row.seller_order_id,
    carrierId: row.carrier_id,
    trackingNumber: row.tracking_number,
    orderState: row.order_state,
    deliveryCodeHash: row.delivery_code_hash,
    failedAttempts: row.failed_attempts,
    maxAttempts: row.max_attempts,
  };
}

/**
 * Expédition PostgreSQL : même machine à états que {@link ShipmentService}, mais l'événement transporteur et
 * la mise à jour de l'état sont écrits dans la même transaction. Un rejeu est un conflit de clé, jamais un
 * second effet.
 */
export class PgShipmentService {
  private readonly maxAttempts: number;
  private readonly policy: DeliveryProofPolicy;
  private readonly generateCode: () => string;

  constructor(
    private readonly db: SqlDatabase,
    private readonly carrier: CarrierProvider,
    options: ShipmentServiceOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 2;
    this.policy = options.deliveryProofPolicy ?? "CODE_REQUIRED";
    this.generateCode = options.generateCode ?? defaultCode;
  }

  async get(shipmentId: string): Promise<Shipment | undefined> {
    const r = await this.db.query<ShipmentRow>(
      `SELECT id, seller_order_id, carrier_id, tracking_number, order_state, delivery_code_hash, failed_attempts, max_attempts
       FROM shipments WHERE id = $1`, [shipmentId]);
    return r.rows[0] ? toShipment(r.rows[0]) : undefined;
  }

  async anomalies(): Promise<ShipmentAnomaly[]> {
    const r = await this.db.query<{ id: string; kind: ShipmentAnomalyKind; shipment_id: string | null; carrier_event_id: string; detail: string; status: "OPEN" }>(
      `SELECT id, kind, shipment_id, carrier_event_id, detail, status FROM shipment_anomalies ORDER BY created_at`);
    return r.rows.map((x) => ({ id: x.id, kind: x.kind, carrierEventId: x.carrier_event_id, detail: x.detail, status: x.status, ...(x.shipment_id ? { shipmentId: x.shipment_id } : {}) }));
  }

  async create(input: CreateShipmentInput): Promise<{ shipment: Shipment; deliveryCode: string | null; effects: readonly StateChange[] }> {
    const existing = await this.get(input.shipmentId);
    if (existing) return { shipment: existing, deliveryCode: null, effects: [] };
    if (input.orderState !== "READY_FOR_PICKUP") throw new Error(`Expédition impossible depuis l'état ${input.orderState}`);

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
    const error = move(shipment, "ASSIGN_PICKUP", "SYSTEM", [], effects);
    if (error) throw new Error(error);

    const created = await withTransaction(this.db, async (tx) => {
      const ins = await tx.query(
        `INSERT INTO shipments (id, seller_order_id, carrier_id, tracking_number, order_state, delivery_code_hash, failed_attempts, max_attempts)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING RETURNING id`,
        [shipment.id, shipment.sellerOrderId, shipment.carrierId, shipment.trackingNumber, shipment.orderState, shipment.deliveryCodeHash, shipment.failedAttempts, shipment.maxAttempts],
      );
      if (ins.rows.length === 0) {
        const res = await tx.query<ShipmentRow>(
          `SELECT id, seller_order_id, carrier_id, tracking_number, order_state, delivery_code_hash, failed_attempts, max_attempts FROM shipments WHERE id = $1`, [shipment.id]);
        return { shipment: toShipment(res.rows[0]!), deliveryCode: null, effects: [] as StateChange[] };
      }
      return { shipment, deliveryCode: code, effects };
    });
    return created;
  }

  async handleTracking(rawBody: string, signature: string | undefined): Promise<TrackingOutcome> {
    let event: TrackingEvent;
    try {
      event = this.carrier.verifyAndParse(rawBody, signature);
    } catch (e) {
      if (e instanceof CarrierError) return { status: "REJECTED", code: e.code };
      throw e;
    }
    return withTransaction(this.db, (tx) => this.applyIn(tx, event));
  }

  async sync(shipmentId: string): Promise<TrackingOutcome[]> {
    const shipment = await this.get(shipmentId);
    if (!shipment) throw new Error(`Expédition inconnue : ${shipmentId}`);
    const events = await this.carrier.fetchTracking(shipment.trackingNumber);
    events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    const out: TrackingOutcome[] = [];
    for (const e of events) out.push(await withTransaction(this.db, (tx) => this.applyIn(tx, e)));
    return out;
  }

  private async applyIn(tx: Db, event: TrackingEvent): Promise<TrackingOutcome> {
    const row = await tx.query<ShipmentRow>(
      `SELECT id, seller_order_id, carrier_id, tracking_number, order_state, delivery_code_hash, failed_attempts, max_attempts
       FROM shipments WHERE tracking_number = $1`, [event.trackingNumber]);
    const found = row.rows[0];
    if (!found) return this.anomaly(tx, "UNKNOWN_SHIPMENT", `Numéro de suivi inconnu : ${event.trackingNumber}`, undefined, event, []);

    const dedup = await tx.query(
      `INSERT INTO carrier_events (carrier, carrier_event_id, tracking_number, payload) VALUES ($1,$2,$3,$4::jsonb)
       ON CONFLICT (carrier, carrier_event_id) DO NOTHING RETURNING carrier_event_id`,
      [this.carrier.id, event.carrierEventId, event.trackingNumber, JSON.stringify(event)]);
    if (dedup.rows.length === 0) return { status: "DUPLICATE" };

    const shipment = toShipment(found);
    const before = shipment.orderState;
    const effects: StateChange[] = [];
    let outcome: TrackingOutcome;

    switch (event.status) {
      case "PICKED_UP":
      case "IN_TRANSIT":
      case "OUT_FOR_DELIVERY": {
        if (before === "DELIVERY_FAILED" && event.status === "OUT_FOR_DELIVERY") {
          outcome = await this.finish(tx, shipment, event, effects, move(shipment, "RESCHEDULE", "SYSTEM", [], effects));
          break;
        }
        const target = event.status === "PICKED_UP" ? 1 : event.status === "IN_TRANSIT" ? 2 : OUT_FOR_DELIVERY_INDEX;
        const idx = CHAIN.indexOf(before as (typeof CHAIN)[number]);
        if (idx < 0 || idx >= target) {
          outcome = { status: "IGNORED", reason: `Événement périmé (${event.status} alors que ${before})` };
          break;
        }
        outcome = await this.finish(tx, shipment, event, effects, advanceTo(shipment, target, effects));
        break;
      }
      case "DELIVERED": {
        if (before === "DELIVERED") {
          outcome = { status: "IGNORED", reason: "Livraison déjà confirmée" };
          break;
        }
        if (before === "RETURN_TO_SELLER") {
          outcome = await this.anomaly(tx, "CONFLICTING_TRACKING", "Livraison annoncée après retour au vendeur", shipment, event, effects);
          break;
        }
        const err = toOutForDelivery(shipment, effects);
        if (err) outcome = await this.finish(tx, shipment, event, effects, err);
        else outcome = await this.deliver(tx, shipment, event, effects);
        break;
      }
      case "DELIVERY_FAILED": {
        if (before === "DELIVERY_FAILED" || before === "DELIVERED" || before === "RETURN_TO_SELLER") {
          outcome = { status: "IGNORED", reason: `Échec sans effet depuis ${before}` };
          break;
        }
        const err = toOutForDelivery(shipment, effects);
        if (err) {
          outcome = await this.finish(tx, shipment, event, effects, err);
          break;
        }
        const failErr = move(shipment, "DELIVERY_FAILED", "CARRIER", ["REASON"], effects);
        if (failErr) {
          outcome = await this.finish(tx, shipment, event, effects, failErr);
          break;
        }
        shipment.failedAttempts += 1;
        if (shipment.failedAttempts >= shipment.maxAttempts) {
          outcome = await this.finish(tx, shipment, event, effects, move(shipment, "RETURN_TO_SELLER", "SYSTEM", [], effects));
        } else {
          outcome = { status: "APPLIED", effects };
        }
        break;
      }
      case "RETURNED_TO_SENDER": {
        if (before === "RETURN_TO_SELLER") {
          outcome = { status: "IGNORED", reason: "Retour déjà enregistré" };
          break;
        }
        if (before !== "DELIVERY_FAILED") {
          outcome = await this.anomaly(tx, "CONFLICTING_TRACKING", `Retour annoncé alors que la commande est ${before}`, shipment, event, effects);
          break;
        }
        outcome = await this.finish(tx, shipment, event, effects, move(shipment, "RETURN_TO_SELLER", "SYSTEM", [], effects));
        break;
      }
    }

    await tx.query(`UPDATE shipments SET order_state = $2, failed_attempts = $3, updated_at = now() WHERE id = $1`,
      [shipment.id, shipment.orderState, shipment.failedAttempts]);
    return outcome;
  }

  private async deliver(tx: Db, shipment: Shipment, event: TrackingEvent, effects: StateChange[]): Promise<TrackingOutcome> {
    const proofs: Proof[] = [];
    if (event.deliveryCode !== undefined) {
      if (!codeMatches(shipment, event.deliveryCode)) {
        return this.anomaly(tx, "DELIVERY_CODE_INVALID", "Code de livraison transmis par le transporteur incorrect", shipment, event, effects);
      }
      proofs.push("DELIVERY_CODE");
    } else if (this.policy === "CARRIER_ATTESTATION" && event.attestation) {
      proofs.push("CARRIER_ATTESTATION");
    } else {
      return this.anomaly(tx, "DELIVERY_PROOF_MISSING", "Livraison annoncée sans preuve acceptable : commande NON marquée livrée, vérification humaine requise", shipment, event, effects);
    }
    return this.finish(tx, shipment, event, effects, move(shipment, "DELIVERY_CONFIRMED", "CARRIER", proofs, effects));
  }

  private async finish(tx: Db, shipment: Shipment, event: TrackingEvent, effects: StateChange[], error: string | null): Promise<TrackingOutcome> {
    if (error) return this.anomaly(tx, "TRANSITION_REFUSED", error, shipment, event, effects);
    return { status: "APPLIED", effects };
  }

  private async anomaly(tx: Db, kind: ShipmentAnomalyKind, detail: string, shipment: Shipment | undefined, event: TrackingEvent, effects: readonly StateChange[]): Promise<TrackingOutcome> {
    const anomaly: ShipmentAnomaly = {
      id: `ship_anomaly_${randomUUID()}`,
      kind,
      carrierEventId: event.carrierEventId,
      detail,
      status: "OPEN",
      ...(shipment ? { shipmentId: shipment.id } : {}),
    };
    await tx.query(`INSERT INTO shipment_anomalies (id, kind, shipment_id, carrier_event_id, detail) VALUES ($1,$2,$3,$4,$5)`,
      [anomaly.id, kind, anomaly.shipmentId ?? null, anomaly.carrierEventId, detail]);
    return { status: "ANOMALY", anomaly, effects };
  }
}
