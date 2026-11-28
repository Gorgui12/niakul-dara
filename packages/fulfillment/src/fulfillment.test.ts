import { beforeEach, describe, expect, it } from "vitest";
import {
  FakeCarrier,
  ShipmentService,
  type ShipmentServiceOptions,
  type TrackingEvent,
  type TrackingStatus,
} from "./index.js";

const CODE = "123456";
let carrier: FakeCarrier;
let service: ShipmentService;
let tracking: string;
let n = 0;

async function setup(options: ShipmentServiceOptions = {}) {
  carrier = new FakeCarrier();
  service = new ShipmentService(carrier, { generateCode: () => CODE, ...options });
  n = 0;
  const created = await service.create({
    shipmentId: "ship_1",
    sellerOrderId: "so_1",
    orderState: "READY_FOR_PICKUP",
    request: {
      reference: "so_1",
      pickupAddress: "Boutique, Dakar",
      deliveryAddress: "Thiès",
      recipientName: "Awa",
      recipientPhone: "+221770000000",
    },
  });
  tracking = created.shipment.trackingNumber;
  return created;
}

function event(status: TrackingStatus, extra: Partial<TrackingEvent> = {}): TrackingEvent {
  n += 1;
  return {
    carrierEventId: `ce_${n}`,
    trackingNumber: tracking,
    status,
    occurredAt: new Date(Date.UTC(2026, 9, 10, 8, n)).toISOString(),
    ...extra,
  };
}

function send(e: TrackingEvent) {
  const { body, signature } = carrier.signedEvent(e);
  return service.handleTracking(body, signature);
}

describe("création", () => {
  it("crée l'expédition, affecte l'enlèvement et ne conserve pas le code en clair", async () => {
    const created = await setup();
    expect(created.shipment.orderState).toBe("PICKUP_ASSIGNED");
    expect(created.effects).toEqual([
      expect.objectContaining({ from: "READY_FOR_PICKUP", to: "PICKUP_ASSIGNED", event: "ASSIGN_PICKUP" }),
    ]);
    expect(created.deliveryCode).toBe(CODE);
    expect(JSON.stringify(created.shipment)).not.toContain(CODE);
    expect(carrier.createdRequests).toHaveLength(1);
  });

  it("est idempotente : un rejeu ne recrée rien chez le transporteur et ne redonne pas le code", async () => {
    await setup();
    const again = await service.create({
      shipmentId: "ship_1",
      sellerOrderId: "so_1",
      orderState: "READY_FOR_PICKUP",
      request: carrier.createdRequests[0]!,
    });
    expect(again.deliveryCode).toBeNull();
    expect(carrier.createdRequests).toHaveLength(1);
  });

  it("deux créations simultanées ne créent qu'une expédition chez le transporteur", async () => {
    carrier = new FakeCarrier();
    service = new ShipmentService(carrier);
    const input = {
      shipmentId: "ship_x",
      sellerOrderId: "so_x",
      orderState: "READY_FOR_PICKUP" as const,
      request: { reference: "so_x", pickupAddress: "a", deliveryAddress: "b", recipientName: "c", recipientPhone: "d" },
    };
    await Promise.all([service.create(input), service.create(input)]);
    expect(carrier.createdRequests).toHaveLength(1);
  });

  it("refuse de créer une expédition pour une commande non prête", async () => {
    carrier = new FakeCarrier();
    service = new ShipmentService(carrier);
    await expect(
      service.create({
        shipmentId: "s",
        sellerOrderId: "o",
        orderState: "PAID",
        request: { reference: "o", pickupAddress: "a", deliveryAddress: "b", recipientName: "c", recipientPhone: "d" },
      }),
    ).rejects.toThrow(/impossible/);
  });
});

describe("suivi nominal et sécurité", () => {
  beforeEach(async () => {
    await setup();
  });

  it("parcours complet jusqu'à DELIVERED avec le bon code", () => {
    expect(send(event("PICKED_UP")).status).toBe("APPLIED");
    expect(send(event("IN_TRANSIT")).status).toBe("APPLIED");
    expect(send(event("OUT_FOR_DELIVERY")).status).toBe("APPLIED");
    const done = send(event("DELIVERED", { deliveryCode: CODE }));
    expect(done).toMatchObject({ status: "APPLIED", effects: [{ to: "DELIVERED", event: "DELIVERY_CONFIRMED" }] });
    expect(service.get("ship_1")?.orderState).toBe("DELIVERED");
  });

  it("rejette une signature invalide et un événement mal formé", () => {
    expect(service.handleTracking(JSON.stringify(event("PICKED_UP")), "faux")).toEqual({
      status: "REJECTED",
      code: "INVALID_SIGNATURE",
    });
    const incomplete = JSON.stringify({ x: 1 });
    expect(service.handleTracking(incomplete, carrier.signRaw(incomplete))).toEqual({
      status: "REJECTED",
      code: "MALFORMED_EVENT",
    });
    expect(service.get("ship_1")?.orderState).toBe("PICKUP_ASSIGNED");
  });

  it("un événement reçu deux fois n'est appliqué qu'une fois", () => {
    const e = event("PICKED_UP");
    expect(send(e).status).toBe("APPLIED");
    expect(send(e)).toEqual({ status: "DUPLICATE" });
  });

  it("signale un numéro de suivi inconnu", () => {
    const out = send({ ...event("PICKED_UP"), trackingNumber: "INCONNU" });
    expect(out).toMatchObject({ status: "ANOMALY", anomaly: { kind: "UNKNOWN_SHIPMENT" } });
  });
});

describe("désordre et étapes manquées", () => {
  beforeEach(async () => {
    await setup();
  });

  it("IN_TRANSIT reçu avant PICKED_UP : rattrape la collecte, puis ignore PICKED_UP tardif", () => {
    const out = send(event("IN_TRANSIT"));
    expect(out).toMatchObject({
      status: "APPLIED",
      effects: [{ event: "PICKUP_DONE" }, { event: "ENTER_TRANSIT" }],
    });
    expect(service.get("ship_1")?.orderState).toBe("IN_TRANSIT");
    expect(send(event("PICKED_UP"))).toMatchObject({ status: "IGNORED" });
    expect(service.get("ship_1")?.orderState).toBe("IN_TRANSIT");
  });

  it("DELIVERED reçu seul traverse toutes les étapes manquées avec un code valide", () => {
    const out = send(event("DELIVERED", { deliveryCode: CODE }));
    expect(out).toMatchObject({ status: "APPLIED" });
    if (out.status === "APPLIED") {
      expect(out.effects.map((e) => e.to)).toEqual(["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"]);
    }
  });

  it("les événements tardifs après livraison sont ignorés", () => {
    send(event("DELIVERED", { deliveryCode: CODE }));
    expect(send(event("IN_TRANSIT"))).toMatchObject({ status: "IGNORED" });
    expect(send(event("DELIVERED", { deliveryCode: CODE }))).toMatchObject({ status: "IGNORED" });
    expect(service.get("ship_1")?.orderState).toBe("DELIVERED");
  });
});

describe("preuve de livraison", () => {
  it("sans code (politique stricte) : la commande n'est PAS livrée, anomalie ouverte, étapes précédentes conservées", async () => {
    await setup();
    const out = send(event("DELIVERED"));
    expect(out).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DELIVERY_PROOF_MISSING" } });
    expect(service.get("ship_1")?.orderState).toBe("OUT_FOR_DELIVERY");
  });

  it("un code erroné n'est pas accepté ; le bon code d'un événement ultérieur l'est", async () => {
    await setup();
    const bad = send(event("DELIVERED", { deliveryCode: "000000" }));
    expect(bad).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DELIVERY_CODE_INVALID" } });
    expect(service.get("ship_1")?.orderState).toBe("OUT_FOR_DELIVERY");
    const good = send(event("DELIVERED", { deliveryCode: CODE }));
    expect(good.status).toBe("APPLIED");
    expect(service.get("ship_1")?.orderState).toBe("DELIVERED");
  });

  it("une attestation du transporteur ne suffit pas en politique stricte", async () => {
    await setup();
    const out = send(event("DELIVERED", { attestation: { reference: "sig_1" } }));
    expect(out).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DELIVERY_PROOF_MISSING" } });
  });

  it("politique CARRIER_ATTESTATION : l'attestation suffit, mais un code faux reste refusé", async () => {
    await setup({ deliveryProofPolicy: "CARRIER_ATTESTATION" });
    const wrong = send(event("DELIVERED", { deliveryCode: "999999", attestation: { reference: "sig_1" } }));
    expect(wrong).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DELIVERY_CODE_INVALID" } });
    const ok = send(event("DELIVERED", { attestation: { reference: "sig_2" } }));
    expect(ok.status).toBe("APPLIED");
    expect(service.get("ship_1")?.orderState).toBe("DELIVERED");
  });

  it("politique CARRIER_ATTESTATION : sans code ni attestation, anomalie", async () => {
    await setup({ deliveryProofPolicy: "CARRIER_ATTESTATION" });
    expect(send(event("DELIVERED"))).toMatchObject({ status: "ANOMALY", anomaly: { kind: "DELIVERY_PROOF_MISSING" } });
  });
});

describe("échecs de livraison", () => {
  beforeEach(async () => {
    await setup();
  });

  it("1er échec : en attente de nouvelle tentative ; la reprogrammation redémarre la livraison", () => {
    send(event("OUT_FOR_DELIVERY"));
    const fail = send(event("DELIVERY_FAILED", { failureReason: "client absent" }));
    expect(fail.status).toBe("APPLIED");
    expect(service.get("ship_1")).toMatchObject({ orderState: "DELIVERY_FAILED", failedAttempts: 1 });
    const retry = send(event("OUT_FOR_DELIVERY"));
    expect(retry).toMatchObject({ status: "APPLIED", effects: [{ event: "RESCHEDULE" }] });
    expect(service.get("ship_1")?.orderState).toBe("OUT_FOR_DELIVERY");
  });

  it("un échec rapporté deux fois sans nouvelle tentative n'est compté qu'une fois", () => {
    send(event("OUT_FOR_DELIVERY"));
    send(event("DELIVERY_FAILED"));
    expect(send(event("DELIVERY_FAILED"))).toMatchObject({ status: "IGNORED" });
    expect(service.get("ship_1")?.failedAttempts).toBe(1);
  });

  it("2e échec : retour automatique au vendeur", () => {
    send(event("OUT_FOR_DELIVERY"));
    send(event("DELIVERY_FAILED"));
    send(event("OUT_FOR_DELIVERY"));
    const second = send(event("DELIVERY_FAILED"));
    expect(second).toMatchObject({
      status: "APPLIED",
      effects: [{ event: "DELIVERY_FAILED" }, { event: "RETURN_TO_SELLER", to: "RETURN_TO_SELLER" }],
    });
    expect(service.get("ship_1")).toMatchObject({ orderState: "RETURN_TO_SELLER", failedAttempts: 2 });
  });

  it("le transporteur peut aussi annoncer lui-même le retour à l'expéditeur après un échec", () => {
    send(event("OUT_FOR_DELIVERY"));
    send(event("DELIVERY_FAILED"));
    expect(send(event("RETURNED_TO_SENDER")).status).toBe("APPLIED");
    expect(service.get("ship_1")?.orderState).toBe("RETURN_TO_SELLER");
    expect(send(event("RETURNED_TO_SENDER"))).toMatchObject({ status: "IGNORED" });
  });

  it("un retour annoncé alors que le colis est en cours de livraison est une anomalie de conflit", () => {
    send(event("OUT_FOR_DELIVERY"));
    expect(send(event("RETURNED_TO_SENDER"))).toMatchObject({ status: "ANOMALY", anomaly: { kind: "CONFLICTING_TRACKING" } });
    expect(service.get("ship_1")?.orderState).toBe("OUT_FOR_DELIVERY");
  });

  it("une livraison annoncée après retour au vendeur est une anomalie de conflit", () => {
    send(event("OUT_FOR_DELIVERY"));
    send(event("DELIVERY_FAILED"));
    send(event("RETURNED_TO_SENDER"));
    expect(send(event("DELIVERED", { deliveryCode: CODE }))).toMatchObject({
      status: "ANOMALY",
      anomaly: { kind: "CONFLICTING_TRACKING" },
    });
  });

  it("respecte un nombre de tentatives configuré", async () => {
    await setup({ maxAttempts: 1 });
    send(event("OUT_FOR_DELIVERY"));
    send(event("DELIVERY_FAILED"));
    expect(service.get("ship_1")?.orderState).toBe("RETURN_TO_SELLER");
  });
});

describe("rattrapage actif (sync)", () => {
  beforeEach(async () => {
    await setup();
  });

  it("rejoue l'historique du transporteur, trié par date, et reste idempotent", async () => {
    const history = [
      event("DELIVERED", { deliveryCode: CODE }),
      event("PICKED_UP"),
      event("OUT_FOR_DELIVERY"),
      event("IN_TRANSIT"),
    ];
    // Les dates suivent l'ordre de création : on les remet dans l'ordre logique avant de les « perdre » en désordre.
    history[1]!.occurredAt = "2026-10-10T08:00:00.000Z";
    history[3]!.occurredAt = "2026-10-10T09:00:00.000Z";
    history[2]!.occurredAt = "2026-10-10T10:00:00.000Z";
    history[0]!.occurredAt = "2026-10-10T11:00:00.000Z";
    carrier.setTracking(tracking, history);

    const first = await service.sync("ship_1");
    expect(first.map((o) => o.status)).toEqual(["APPLIED", "APPLIED", "APPLIED", "APPLIED"]);
    expect(service.get("ship_1")?.orderState).toBe("DELIVERED");

    const second = await service.sync("ship_1");
    expect(second.every((o) => o.status === "DUPLICATE")).toBe(true);
  });

  it("refuse de synchroniser une expédition inconnue", async () => {
    await expect(service.sync("inconnue")).rejects.toThrow(/inconnue/);
  });
});
