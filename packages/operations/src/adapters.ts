import type { CaseRecord, IngestInput, OperationsCenter } from "./cases.js";

/** Formes structurelles minimales des anomalies émises par les autres modules (pas de dépendance directe). */
export interface PaymentAnomalyLike {
  id: string;
  kind: string;
  paymentId?: string;
  detail: string;
}
export interface ShipmentAnomalyLike {
  id: string;
  kind: string;
  shipmentId?: string;
  detail: string;
}
export interface ReconciliationGapLike {
  orderId: string;
  detail: string;
  amountMinor?: number;
}

export function fromPaymentAnomaly(a: PaymentAnomalyLike, orderId?: string, amountMinor?: number): IngestInput {
  return {
    source: "PAYMENT",
    sourceId: a.id,
    kind: a.kind,
    detail: a.detail,
    ...(orderId !== undefined ? { orderId } : {}),
    ...(amountMinor !== undefined ? { amountAtStakeMinor: amountMinor } : {}),
  };
}

export function fromShipmentAnomaly(a: ShipmentAnomalyLike, orderId?: string): IngestInput {
  return { source: "SHIPMENT", sourceId: a.id, kind: a.kind, detail: a.detail, ...(orderId !== undefined ? { orderId } : {}) };
}

export function fromReconciliationGap(g: ReconciliationGapLike): IngestInput {
  return {
    source: "RECONCILIATION",
    sourceId: `gap:${g.orderId}`,
    kind: "RECONCILIATION_GAP",
    detail: g.detail,
    orderId: g.orderId,
    ...(g.amountMinor !== undefined ? { amountAtStakeMinor: g.amountMinor } : {}),
  };
}

/** Ingère un lot ; idempotent. Retourne les cas (créés ou existants). */
export function ingestAll(center: OperationsCenter, inputs: readonly IngestInput[]): CaseRecord[] {
  return inputs.map((i) => center.ingest(i));
}
