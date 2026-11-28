import { describe, expect, it } from "vitest";
import { AuditLog, OperationsCenter, fromPaymentAnomaly, fromReconciliationGap, fromShipmentAnomaly, ingestAll } from "./index.js";

const H = 3_600_000;
const T0 = Date.UTC(2026, 9, 11, 8);
const support = { id: "sup1", role: "SUPPORT" as const };
const fin1 = { id: "fin1", role: "FINANCE" as const };
const fin2 = { id: "fin2", role: "FINANCE" as const };
const admin = { id: "adm", role: "ADMIN" as const };

function setup() {
  let now = T0;
  const c = new OperationsCenter(() => now);
  return { c, advance: (ms: number) => (now += ms) };
}

describe("ingestion", () => {
  it("est idempotente : la même anomalie ne crée qu'un cas", () => {
    const { c } = setup();
    const a = c.ingest(fromPaymentAnomaly({ id: "an1", kind: "AMOUNT_MISMATCH", detail: "x" }, "o1", 5000));
    const b = c.ingest(fromPaymentAnomaly({ id: "an1", kind: "AMOUNT_MISMATCH", detail: "x" }, "o1", 5000));
    expect(a).toBe(b);
    expect(c.audit.list()).toHaveLength(1);
  });
  it("gravité : table, montant élevé → P1, type inconnu → P2", () => {
    const { c } = setup();
    expect(c.ingest(fromShipmentAnomaly({ id: "s1", kind: "UNKNOWN_SHIPMENT", detail: "" })).severity).toBe("P3");
    expect(c.ingest(fromPaymentAnomaly({ id: "p1", kind: "UNKNOWN_PAYMENT", detail: "" }, "o", 500_000)).severity).toBe("P1");
    expect(c.ingest(fromPaymentAnomaly({ id: "p2", kind: "TOTALLY_NEW", detail: "" })).severity).toBe("P2");
    expect(c.ingest(fromReconciliationGap({ orderId: "o9", detail: "écart" })).severity).toBe("P1");
  });
  it("ingestAll traite un lot", () => {
    const { c } = setup();
    expect(ingestAll(c, [fromShipmentAnomaly({ id: "a", kind: "DELIVERY_PROOF_MISSING", detail: "" }), fromShipmentAnomaly({ id: "b", kind: "DELIVERY_PROOF_MISSING", detail: "" })])).toHaveLength(2);
  });
});

describe("habilitations et assignation", () => {
  it("chaque rôle ne traite que son périmètre ; ADMIN tout", () => {
    const { c } = setup();
    const pay = c.ingest(fromPaymentAnomaly({ id: "p1", kind: "AMOUNT_MISMATCH", detail: "" }));
    const shp = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    expect(c.claim(pay.id, support)).toMatchObject({ ok: false, code: "NOT_ALLOWED" });
    expect(c.claim(shp.id, fin1)).toMatchObject({ ok: false, code: "NOT_ALLOWED" });
    expect(c.claim(pay.id, fin1)).toMatchObject({ ok: true });
    expect(c.claim(shp.id, admin)).toMatchObject({ ok: true });
    expect(c.queue(support).map((r) => r.id)).toEqual([shp.id]);
    expect(c.queue(fin1).map((r) => r.id)).toEqual([pay.id]);
  });
  it("un cas pris ne peut pas être volé ; ADMIN réaffecte vers un opérateur habilité", () => {
    const { c } = setup();
    const r = c.ingest(fromPaymentAnomaly({ id: "p1", kind: "AMOUNT_MISMATCH", detail: "" }));
    c.claim(r.id, fin1);
    expect(c.claim(r.id, fin2)).toMatchObject({ code: "ALREADY_ASSIGNED" });
    expect(c.reassign(r.id, fin1, fin2)).toMatchObject({ code: "NOT_ALLOWED" });
    expect(c.reassign(r.id, admin, support)).toMatchObject({ code: "NOT_ALLOWED" });
    expect(c.reassign(r.id, admin, fin2)).toMatchObject({ ok: true });
    expect(c.get(r.id)?.assignee).toBe("fin2");
  });
  it("libération : seul l'assigné ou un ADMIN", () => {
    const { c } = setup();
    const r = c.ingest(fromPaymentAnomaly({ id: "p1", kind: "AMOUNT_MISMATCH", detail: "" }));
    c.claim(r.id, fin1);
    expect(c.release(r.id, fin2)).toMatchObject({ code: "NOT_ASSIGNEE" });
    expect(c.release(r.id, fin1)).toMatchObject({ ok: true });
    expect(c.get(r.id)?.status).toBe("OPEN");
  });
});

describe("résolution", () => {
  it("exige d'être assigné, un code et une note", () => {
    const { c } = setup();
    const r = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    expect(c.resolve(r.id, support, "OK", "n")).toMatchObject({ code: "NOT_ASSIGNEE" });
    c.claim(r.id, support);
    expect(c.resolve(r.id, support, "", "n")).toMatchObject({ code: "INVALID_INPUT" });
    expect(c.resolve(r.id, support, "FIXED", " ")).toMatchObject({ code: "INVALID_INPUT" });
    expect(c.resolve(r.id, support, "FIXED", "Client rappelé")).toMatchObject({ ok: true });
    expect(c.get(r.id)?.status).toBe("RESOLVED");
    expect(c.claim(r.id, support)).toMatchObject({ code: "INVALID_STATE" });
  });
  it("quatre yeux au-dessus du seuil : approbateur différent, jamais SUPPORT", () => {
    const { c } = setup();
    const r = c.openRecovery({ orderId: "o1", sellerId: "s1", shortfallMinor: 250_000, reference: "r1" });
    c.claim(r.id, fin1);
    c.resolve(r.id, fin1, "RECOVERED", "Compensé sur prochaines ventes");
    expect(c.get(r.id)?.status).toBe("PENDING_APPROVAL");
    expect(c.approve(r.id, fin1)).toMatchObject({ code: "SAME_PERSON" });
    expect(c.approve(r.id, support)).toMatchObject({ code: "NOT_ALLOWED" });
    expect(c.approve(r.id, fin2)).toMatchObject({ ok: true });
    expect(c.get(r.id)?.resolution?.approvedBy).toBe("fin2");
    expect(c.get(r.id)?.status).toBe("RESOLVED");
  });
  it("refus de la proposition : retour à l'assigné, motif journalisé", () => {
    const { c } = setup();
    const r = c.openRecovery({ orderId: "o1", sellerId: "s1", shortfallMinor: 250_000, reference: "r1" });
    c.claim(r.id, fin1);
    c.resolve(r.id, fin1, "WRITE_OFF", "Perte");
    expect(c.rejectResolution(r.id, fin2, "")).toMatchObject({ code: "INVALID_INPUT" });
    expect(c.rejectResolution(r.id, fin2, "Preuves insuffisantes")).toMatchObject({ ok: true });
    expect(c.get(r.id)).toMatchObject({ status: "IN_PROGRESS", resolution: null });
    expect(c.audit.list(r.id).at(-1)?.detail).toBe("Preuves insuffisantes");
  });
  it("mise en attente : exige l'assigné et une note", () => {
    const { c } = setup();
    const r = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    c.claim(r.id, support);
    expect(c.wait(r.id, support, "")).toMatchObject({ code: "INVALID_INPUT" });
    expect(c.wait(r.id, support, "Attente La Poste")).toMatchObject({ ok: true });
  });
});

describe("SLA et tableau de bord", () => {
  it("escalade une fois par échéance dépassée ; P3 → P2 au premier niveau ; WAITING n'escalade pas", () => {
    const { c, advance } = setup();
    const a = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "UNKNOWN_SHIPMENT", detail: "" }));
    const b = c.ingest(fromShipmentAnomaly({ id: "s2", kind: "UNKNOWN_SHIPMENT", detail: "" }));
    c.claim(b.id, support);
    c.wait(b.id, support, "attente");
    advance(71 * H);
    expect(c.escalateOverdue()).toHaveLength(0);
    advance(2 * H);
    expect(c.escalateOverdue().map((r) => r.id)).toEqual([a.id]);
    expect(c.get(a.id)).toMatchObject({ escalationLevel: 1, severity: "P2" });
    expect(c.escalateOverdue()).toHaveLength(0);
    advance(72 * H);
    expect(c.escalateOverdue()).toHaveLength(1);
    expect(c.get(a.id)?.escalationLevel).toBe(2);
    expect(c.get(b.id)?.escalationLevel).toBe(0);
  });
  it("file triée par gravité puis échéance", () => {
    const { c, advance } = setup();
    c.ingest(fromShipmentAnomaly({ id: "s1", kind: "UNKNOWN_SHIPMENT", detail: "" }));
    advance(H);
    c.ingest(fromPaymentAnomaly({ id: "p1", kind: "AMOUNT_MISMATCH", detail: "" }));
    advance(H);
    c.ingest(fromShipmentAnomaly({ id: "s2", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    expect(c.queue(admin).map((r) => r.id)).toEqual(["PAYMENT:p1", "SHIPMENT:s2", "SHIPMENT:s1"]);
  });
  it("tableau de bord", () => {
    const { c, advance } = setup();
    c.ingest(fromPaymentAnomaly({ id: "p1", kind: "AMOUNT_MISMATCH", detail: "" }, "o", 10_000));
    const s = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    c.claim(s.id, support);
    c.resolve(s.id, support, "OK", "fait");
    advance(5 * H);
    expect(c.dashboard()).toMatchObject({ open: 1, overdue: 1, oldestOpenAgeMs: 5 * H, amountAtStakeMinor: 10_000, bySeverity: { P1: 1, P2: 0, P3: 0 } });
    expect(c.dashboard().byStatus.RESOLVED).toBe(1);
  });
});

describe("journal d'audit", () => {
  it("chaîne intacte, et toute altération est détectée", () => {
    const log = new AuditLog();
    log.append(1, "a", "X", "c1");
    log.append(2, "b", "Y", "c1", "d");
    log.append(3, "a", "Z", "c2");
    expect(log.verify()).toBeNull();
    const copy = log.list().map((e) => ({ ...e }));
    copy[1] = { ...copy[1]!, actor: "mallory" };
    expect(log.verify(copy)).toBe(2);
    expect(log.verify([copy[0]!, log.list()[2]!])).toBe(3);
  });
  it("les entrées sont figées", () => {
    const log = new AuditLog();
    const e = log.append(1, "a", "X", "c1");
    expect(() => {
      (e as { actor: string }).actor = "x";
    }).toThrow();
  });
  it("toutes les actions du centre sont journalisées", () => {
    const { c } = setup();
    const r = c.ingest(fromShipmentAnomaly({ id: "s1", kind: "DELIVERY_CODE_INVALID", detail: "" }));
    c.claim(r.id, support);
    c.resolve(r.id, support, "OK", "fait");
    expect(c.audit.list(r.id).map((e) => e.action)).toEqual(["CASE_OPENED", "CASE_CLAIMED", "CASE_RESOLVED"]);
    expect(c.audit.verify()).toBeNull();
  });
});
