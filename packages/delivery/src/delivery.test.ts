import { describe, expect, it, vi } from "vitest";
import { DeliveryService, type RegisterParcelInput } from "./delivery.js";
import { hashCode, type Location } from "./model.js";

const loc = (label: string, city = "Dakar"): Location => ({
  label, city, line: "Rue 10", contactName: "Awa", phone: "770000000", instructions: "", point: null,
});

function setup(nowRef = { t: 1_000_000 }) {
  // Code déterministe pour pouvoir l'utiliser dans les tests.
  const codes = ["123456", "654321", "000001"];
  let i = 0;
  const svc = new DeliveryService(() => nowRef.t, undefined, () => codes[i++ % codes.length]!);
  return { svc, nowRef };
}

function verifiedDriver(svc: DeliveryService, name = "Moussa") {
  const d = svc.registerDriver({ name, phone: "771111111", vehicle: "MOTO", capacity: 5 });
  svc.decideDriver(d.id, "VERIFIED", "admin1");
  svc.setAvailability(d.id, "AVAILABLE");
  return d;
}

function parcelInput(over: Partial<RegisterParcelInput> = {}): RegisterParcelInput {
  return { orderId: "o1", sellerOrderId: "so1", storeId: "st1", storeName: "Boutique A", pickup: loc("Boutique A"), destination: loc("Client 1"), ...over };
}

function missionWith(svc: DeliveryService, driverId: string, parcels = 1) {
  const ids: string[] = [];
  for (let n = 0; n < parcels; n++) {
    const p = svc.registerParcel(parcelInput({ sellerOrderId: `so${n + 1}` }));
    if (!p.ok) throw new Error("parcel");
    ids.push(p.value.id);
  }
  const m = svc.createMission({ type: "DELIVERY", parcelIds: ids, pickup: loc("Boutique A"), destination: loc("Client") });
  if (!m.ok) throw new Error("mission");
  return { mission: m.value.mission, code: m.value.deliveryCode, ids, driverId };
}

describe("livreurs", () => {
  it("un nouveau livreur est indisponible et non vérifié", () => {
    const { svc } = setup();
    const d = svc.registerDriver({ name: "Awa", phone: "770000001" });
    expect(d.status).toBe("UNAVAILABLE");
    expect(d.verification).toBe("PENDING");
  });

  it("refuse d'affecter un livreur non vérifié, puis l'autorise après décision", () => {
    const { svc } = setup();
    const { mission } = missionWith(svc, "");
    const d = svc.registerDriver({ name: "Awa", phone: "770000001" });
    expect(svc.assign(mission.id, d.id)).toMatchObject({ ok: false, code: "DRIVER_UNAVAILABLE" });
    svc.decideDriver(d.id, "VERIFIED", "admin1");
    svc.setAvailability(d.id, "AVAILABLE");
    expect(svc.assign(mission.id, d.id).ok).toBe(true);
  });

  it("refuse un livreur suspendu et respecte la capacité", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    svc.setAvailability(d.id, "SUSPENDED");
    const { mission } = missionWith(svc, "");
    expect(svc.assign(mission.id, d.id)).toMatchObject({ ok: false, code: "DRIVER_SUSPENDED" });

    const big = svc.registerDriver({ name: "Cap", phone: "770000002", capacity: 1 });
    svc.decideDriver(big.id, "VERIFIED", "admin1");
    svc.setAvailability(big.id, "AVAILABLE");
    const three = missionWith(svc, "", 3);
    expect(svc.assign(three.mission.id, big.id)).toMatchObject({ ok: false, code: "CAPACITY_EXCEEDED" });
  });

  it("relie, délie et réaffecte un compte sans jamais le partager entre deux livreurs", () => {
    const { svc } = setup();
    const a = verifiedDriver(svc, "A");
    const b = verifiedDriver(svc, "B");
    expect(svc.linkAccount(a.id, " usr_1 ").ok).toBe(true);
    expect(svc.driverByAccount("usr_1")?.id).toBe(a.id);
    expect(svc.linkAccount(b.id, "usr_1")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(svc.reassignAccount("usr_1", b.id).ok).toBe(true);
    expect(svc.driverByAccount("usr_1")?.id).toBe(b.id);
    expect(svc.getDriver(a.id)!.accountId).toBeNull();
    expect(svc.unlinkAccount(a.id).ok).toBe(true); // idempotent
    expect(svc.unlinkAccount(b.id).ok).toBe(true);
    expect(svc.driverByAccount("usr_1")).toBeUndefined();
    expect(svc.events().some((e) => e.action === "DRIVER_ACCOUNT_UNLINKED")).toBe(true);
  });

  it("interdit de délier ou changer le compte d'un livreur en mission", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    svc.linkAccount(d.id, "usr_1");
    const { mission } = missionWith(svc, d.id);
    expect(svc.assign(mission.id, d.id).ok).toBe(true);
    expect(svc.accept(mission.id, d.id).ok).toBe(true);
    expect(svc.unlinkAccount(d.id)).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(svc.reassignAccount("usr_2", d.id)).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(svc.getDriver(d.id)!.accountId).toBe("usr_1");
  });
});

describe("colis et création de mission", () => {
  it("enregistre un colis prêt à collecter et refuse une adresse incomplète", () => {
    const { svc } = setup();
    expect(svc.registerParcel(parcelInput())).toMatchObject({ ok: true });
    const bad = svc.registerParcel(parcelInput({ destination: { ...loc("x"), phone: "" } }));
    expect(bad).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("crée une mission, renvoie le code une seule fois et rattache les colis", () => {
    const { svc } = setup();
    const { mission, ids } = missionWith(svc, "", 2);
    expect(mission.state).toBe("UNASSIGNED");
    expect(mission.parcelIds).toHaveLength(2);
    expect(svc.listParcels({ missionId: mission.id })).toHaveLength(2);
    for (const id of ids) expect(svc.getParcel(id)!.state).toBe("READY_FOR_PICKUP");
  });

  it("refuse de réutiliser un colis déjà rattaché", () => {
    const { svc } = setup();
    const { ids } = missionWith(svc, "");
    const again = svc.createMission({ type: "DELIVERY", parcelIds: ids, pickup: loc("A"), destination: loc("B") });
    expect(again).toMatchObject({ ok: false, code: "INVALID_STATE" });
  });
});

describe("dispatch : affectation et concurrence", () => {
  it("empêche une double affectation concurrente", () => {
    const { svc } = setup();
    const a = verifiedDriver(svc, "A");
    const b = verifiedDriver(svc, "B");
    const { mission } = missionWith(svc, "");
    expect(svc.assign(mission.id, a.id).ok).toBe(true);
    expect(svc.assign(mission.id, b.id)).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(svc.getMission(mission.id)!.driverId).toBe(a.id);
  });

  it("réaffecte avant acceptation et libère le précédent livreur", () => {
    const { svc } = setup();
    const a = verifiedDriver(svc, "A");
    const b = verifiedDriver(svc, "B");
    const { mission } = missionWith(svc, "");
    svc.assign(mission.id, a.id);
    expect(svc.reassign(mission.id, b.id, "OPERATOR").ok).toBe(true);
    expect(svc.getMission(mission.id)!.driverId).toBe(b.id);
    expect(svc.getDriver(a.id)!.status).toBe("AVAILABLE");
  });
});

describe("parcours terrain", () => {
  it("accepte, collecte (avec colis manquant) puis livre avec le bon code", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    const { mission, code, ids } = missionWith(svc, "", 2);
    svc.assign(mission.id, d.id);
    expect(svc.accept(mission.id, d.id).ok).toBe(true);
    expect(svc.getDriver(d.id)!.status).toBe("ON_MISSION");
    svc.arriveAtPickup(mission.id, d.id);
    expect(svc.confirmPickup(mission.id, d.id, { scannedParcelIds: [ids[0]!], missingParcelIds: [ids[1]!] }).ok).toBe(true);
    expect(svc.getParcel(ids[0]!)!.state).toBe("PICKED_UP");
    expect(svc.listIncidents({ status: "OPEN" })).toHaveLength(1);
    expect(svc.departForDelivery(mission.id, d.id).ok).toBe(true);
    expect(svc.getParcel(ids[0]!)!.state).toBe("OUT_FOR_DELIVERY");
    // mauvais code
    expect(svc.complete(mission.id, d.id, { type: "DELIVERY_CODE", reference: "999999", at: 1, capturedBy: d.id })).toMatchObject({ ok: false, code: "DELIVERY_CODE_INVALID" });
    expect(svc.complete(mission.id, d.id, { type: "DELIVERY_CODE", reference: code, at: 1, capturedBy: d.id }).ok).toBe(true);
    expect(svc.getMission(mission.id)!.state).toBe("COMPLETED");
    expect(svc.getParcel(ids[0]!)!.state).toBe("DELIVERED");
    expect(svc.getDriver(d.id)!.status).toBe("AVAILABLE");
    // idempotent
    expect(svc.complete(mission.id, d.id, { type: "DELIVERY_CODE", reference: code, at: 2, capturedBy: d.id }).ok).toBe(true);
  });

  it("refuse une livraison sans preuve sous politique stricte", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    const { mission, ids } = missionWith(svc, "");
    svc.assign(mission.id, d.id); svc.accept(mission.id, d.id); svc.arriveAtPickup(mission.id, d.id);
    svc.confirmPickup(mission.id, d.id, { scannedParcelIds: ids });
    svc.departForDelivery(mission.id, d.id);
    expect(svc.complete(mission.id, d.id, { type: "PHOTO", reference: "p.jpg", at: 1, capturedBy: d.id })).toMatchObject({ ok: false, code: "PROOF_MISSING" });
  });

  it("accepte une photo sous politique souple", () => {
    const now = { t: 1 };
    const svc = new DeliveryService(() => now.t, { maxAttempts: 2, proofPolicy: "ANY_PROOF", defaultZone: "dakar", missionDueMs: null });
    const d = verifiedDriver(svc);
    const { mission, ids } = missionWith(svc, d.id);
    svc.assign(mission.id, d.id); svc.accept(mission.id, d.id); svc.arriveAtPickup(mission.id, d.id);
    svc.confirmPickup(mission.id, d.id, { scannedParcelIds: ids });
    svc.departForDelivery(mission.id, d.id);
    expect(svc.complete(mission.id, d.id, { type: "PHOTO", reference: "p.jpg", at: 1, capturedBy: d.id }).ok).toBe(true);
  });
});

describe("échecs de livraison", () => {
  it("enregistre un échec, autorise une seconde tentative puis retourne au vendeur", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    const { mission, ids } = missionWith(svc, "");
    svc.assign(mission.id, d.id); svc.accept(mission.id, d.id); svc.arriveAtPickup(mission.id, d.id);
    svc.confirmPickup(mission.id, d.id, { scannedParcelIds: ids });
    svc.departForDelivery(mission.id, d.id);
    expect(svc.failDelivery(mission.id, d.id, "RECIPIENT_ABSENT", "Personne").ok).toBe(true);
    let m = svc.getMission(mission.id)!;
    expect(m.attempts).toBe(1);
    expect(m.state).toBe("OUT_FOR_DELIVERY");
    expect(svc.getParcel(ids[0]!)!.state).toBe("DELIVERY_FAILED");
    expect(svc.failDelivery(mission.id, d.id, "RECIPIENT_ABSENT", "Toujours absent").ok).toBe(true);
    m = svc.getMission(mission.id)!;
    expect(m.attempts).toBe(2);
    expect(m.state).toBe("FAILED");
    expect(svc.getParcel(ids[0]!)!.state).toBe("RETURNING");
    expect(svc.getDriver(d.id)!.status).toBe("AVAILABLE");
    expect(svc.listIncidents({ status: "OPEN" })).toHaveLength(2);
  });
});

describe("annulation et incidents", () => {
  it("annule une mission non collectée et remet les colis en attente", () => {
    const { svc } = setup();
    const { mission, ids } = missionWith(svc, "");
    expect(svc.cancel(mission.id, "OPERATOR", "Adresse erronée").ok).toBe(true);
    expect(svc.getParcel(ids[0]!)!.state).toBe("READY_FOR_PICKUP");
    expect(svc.getParcel(ids[0]!)!.missionId).toBeNull();
  });

  it("signale et résout un incident", () => {
    const { svc } = setup();
    const d = verifiedDriver(svc);
    const { mission } = missionWith(svc, d.id);
    svc.assign(mission.id, d.id); svc.accept(mission.id, d.id);
    const inc = svc.reportIncident(mission.id, d.id, "PARCEL_DAMAGED", "Carton déchiré");
    expect(inc.ok).toBe(true);
    if (!inc.ok) return;
    expect(svc.resolveIncident(inc.value.id, "admin1", "Remplacé").ok).toBe(true);
    expect(svc.listIncidents()).toHaveLength(1);
    expect(svc.listIncidents()[0]!.status).toBe("RESOLVED");
  });
});

describe("sécurité", () => {
  it("un autre livreur ne peut pas agir sur une mission qui n'est pas la sienne", () => {
    const { svc } = setup();
    const a = verifiedDriver(svc, "A");
    const b = verifiedDriver(svc, "B");
    const { mission } = missionWith(svc, "");
    svc.assign(mission.id, a.id);
    expect(svc.accept(mission.id, b.id)).toMatchObject({ ok: false, code: "NOT_ASSIGNEE" });
    svc.accept(mission.id, a.id);
    expect(svc.failDelivery(mission.id, b.id, "RECIPIENT_ABSENT", "x")).toMatchObject({ ok: false, code: "NOT_ASSIGNEE" });
  });
});

describe("tableau de bord", () => {
  it("compte colis, missions, livreurs, incidents et retards", () => {
    const now = { t: 1_000 };
    const codes = ["111111"];
    const svc = new DeliveryService(() => now.t, { maxAttempts: 2, proofPolicy: "CODE_REQUIRED", defaultZone: "dakar", missionDueMs: 100 }, () => codes[0]!);
    const d = verifiedDriver(svc);
    const { mission } = missionWith(svc, "");
    svc.assign(mission.id, d.id);
    now.t += 1_000; // dépasse l'échéance
    const o = svc.overview();
    expect(o.missions.ASSIGNED).toBe(1);
    expect(o.drivers.AVAILABLE).toBe(1);
    expect(o.overdueMissions).toBe(1);
  });

  it("détermine l'empreinte du code indépendamment du colis", () => {
    expect(hashCode("mis_1", "123456")).toBe(hashCode("mis_1", "123456"));
    expect(hashCode("mis_1", "123456")).not.toBe(hashCode("mis_2", "123456"));
  });
});

describe("horloge injectée", () => {
  it("horodate les événements avec l'horloge fournie", () => {
    const now = vi.fn(() => 42);
    const svc = new DeliveryService(now);
    svc.registerParcel(parcelInput());
    expect(now).toHaveBeenCalled();
    expect(svc.events().every((e) => e.at === 42)).toBe(true);
  });
});
