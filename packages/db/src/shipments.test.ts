import { PGlite } from "@electric-sql/pglite";
import { FakeCarrier, type TrackingEvent } from "@nakul/fulfillment";
import { beforeEach, describe, expect, it } from "vitest";
import { PgShipmentService, migrate } from "./index.js";

let db: PGlite;
beforeEach(async () => {
  db = new PGlite();
  await migrate(db);
  await db.exec(`INSERT INTO seller_orders (id, seller_id, order_id, state) VALUES ('so1','s1','o1','READY_FOR_PICKUP'), ('so2','s2','o2','READY_FOR_PICKUP')`);
});

const base = { pickupAddress: "Dakar", deliveryAddress: "Thiès", recipientName: "Awa", recipientPhone: "+221700000000" };

function tracking(over: Partial<TrackingEvent> & Pick<TrackingEvent, "carrierEventId" | "trackingNumber" | "status">): TrackingEvent {
  return { occurredAt: "2026-12-13T10:00:00.000Z", ...over };
}

describe("PgShipmentService : suivi transporteur transactionnel", () => {
  it("création et avancement tolérant au désordre, preuve de livraison exigée, rejeu idempotent", async () => {
    const carrier = new FakeCarrier();
    const svc = new PgShipmentService(db, carrier, { generateCode: () => "123456" });
    const created = await svc.create({ shipmentId: "sh1", sellerOrderId: "so1", orderState: "READY_FOR_PICKUP", request: { reference: "so1", ...base } });
    expect(created.shipment.orderState).toBe("PICKUP_ASSIGNED");
    expect(created.deliveryCode).toBe("123456");
    const trackingNumber = created.shipment.trackingNumber;

    const skip = carrier.signedEvent(tracking({ carrierEventId: "e1", trackingNumber, status: "IN_TRANSIT" }));
    const advanced = await svc.handleTracking(skip.body, skip.signature);
    expect(advanced.status).toBe("APPLIED");
    if (advanced.status === "APPLIED") expect(advanced.effects.map((e) => e.to)).toEqual(["PICKED_UP", "IN_TRANSIT"]);
    expect((await svc.get("sh1"))?.orderState).toBe("IN_TRANSIT");

    const noProof = carrier.signedEvent(tracking({ carrierEventId: "e2", trackingNumber, status: "DELIVERED" }));
    const missing = await svc.handleTracking(noProof.body, noProof.signature);
    expect(missing.status).toBe("ANOMALY");
    if (missing.status === "ANOMALY") expect(missing.anomaly.kind).toBe("DELIVERY_PROOF_MISSING");
    expect((await svc.get("sh1"))?.orderState).toBe("OUT_FOR_DELIVERY");
    expect((await svc.handleTracking(noProof.body, noProof.signature)).status).toBe("DUPLICATE");

    const wrong = carrier.signedEvent(tracking({ carrierEventId: "e3", trackingNumber, status: "DELIVERED", deliveryCode: "000000" }));
    const invalid = await svc.handleTracking(wrong.body, wrong.signature);
    expect(invalid.status).toBe("ANOMALY");
    if (invalid.status === "ANOMALY") expect(invalid.anomaly.kind).toBe("DELIVERY_CODE_INVALID");

    const ok = carrier.signedEvent(tracking({ carrierEventId: "e4", trackingNumber, status: "DELIVERED", deliveryCode: "123456" }));
    const delivered = await svc.handleTracking(ok.body, ok.signature);
    expect(delivered.status).toBe("APPLIED");
    if (delivered.status === "APPLIED") expect(delivered.effects.at(-1)?.to).toBe("DELIVERED");
    expect((await svc.get("sh1"))?.orderState).toBe("DELIVERED");
    expect((await svc.anomalies()).map((a) => a.kind)).toEqual(["DELIVERY_PROOF_MISSING", "DELIVERY_CODE_INVALID"]);
  });

  it("création idempotente : un rejeu ne renvoie jamais le code en clair", async () => {
    const carrier = new FakeCarrier();
    const svc = new PgShipmentService(db, carrier, { generateCode: () => "654321" });
    const input = { shipmentId: "sh2", sellerOrderId: "so2", orderState: "READY_FOR_PICKUP" as const, request: { reference: "so2", ...base } };
    const first = await svc.create(input);
    const replay = await svc.create(input);
    expect(first.deliveryCode).toBe("654321");
    expect(replay.deliveryCode).toBeNull();
    expect(replay.shipment.id).toBe(first.shipment.id);
    expect(carrier.createdRequests).toHaveLength(1);
  });
});
