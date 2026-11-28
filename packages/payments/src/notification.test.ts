import { Ledger } from "@nakul/ledger";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeProvider, PaymentService, type ProviderEvent, receiveNotification } from "./index.js";

const NOW = Date.UTC(2026, 9, 10, 12, 0, 0);
const REF = "ref_1";

function makeEvent(partial: Partial<ProviderEvent> = {}): ProviderEvent {
  return {
    providerEventId: "evt_1",
    type: "payment.succeeded",
    providerReference: REF,
    amount: 100_000,
    currency: "XOF",
    sequence: 1,
    occurredAt: new Date(NOW).toISOString(),
    ...partial,
  };
}

function setup(weak: boolean) {
  const provider = new FakeProvider("secret", weak);
  const ledger = new Ledger();
  const service = new PaymentService(ledger, provider);
  service.initiate({
    paymentId: "pay_1",
    orderId: "order_1",
    amount: 100_000,
    currency: "XOF",
    providerReference: REF,
    now: NOW,
    ttlMinutes: 15,
  });
  return { provider, ledger, service };
}

describe("authentification faible : toute notification doit être confirmée par l'API", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup(true);
  });

  it("un faux succès (l'API répond « en attente ») n'est PAS appliqué", async () => {
    const { body, signature } = ctx.provider.signedWebhook(makeEvent());
    const out = await receiveNotification(ctx.service, ctx.provider, body, signature);
    expect(out).toMatchObject({ status: "ANOMALY", anomaly: { kind: "NOTIFICATION_NOT_CONFIRMED" } });
    expect(ctx.service.get("pay_1")?.status).toBe("PENDING");
    expect(ctx.ledger.list()).toHaveLength(0);
  });

  it("un montant falsifié (l'API confirme un autre montant) n'est pas appliqué", async () => {
    ctx.provider.setStatus(REF, { state: "SUCCEEDED", amount: 1_000, currency: "XOF" });
    const { body, signature } = ctx.provider.signedWebhook(makeEvent());
    const out = await receiveNotification(ctx.service, ctx.provider, body, signature);
    expect(out.status).toBe("ANOMALY");
    expect(ctx.ledger.list()).toHaveLength(0);
  });

  it("un vrai succès, confirmé par l'API, est appliqué", async () => {
    ctx.provider.setStatus(REF, { state: "SUCCEEDED", amount: 100_000, currency: "XOF" });
    const { body, signature } = ctx.provider.signedWebhook(makeEvent());
    const out = await receiveNotification(ctx.service, ctx.provider, body, signature);
    expect(out).toMatchObject({ status: "APPLIED", effects: [{ type: "PAYMENT_CONFIRMED" }] });
    expect(ctx.ledger.balance("CUSTOMER_FUNDS_HELD", "order_1")).toBe(100_000);
  });

  it("une notification non confirmée n'est pas marquée traitée : la vraie arrive ensuite et aboutit", async () => {
    const { body, signature } = ctx.provider.signedWebhook(makeEvent());
    await receiveNotification(ctx.service, ctx.provider, body, signature);
    ctx.provider.setStatus(REF, { state: "SUCCEEDED", amount: 100_000, currency: "XOF" });
    const retry = await receiveNotification(ctx.service, ctx.provider, body, signature);
    expect(retry.status).toBe("APPLIED");
  });

  it("une notification forgée répétée n'ouvre qu'une seule anomalie", async () => {
    const { body, signature } = ctx.provider.signedWebhook(makeEvent());
    await receiveNotification(ctx.service, ctx.provider, body, signature);
    await receiveNotification(ctx.service, ctx.provider, body, signature);
    await receiveNotification(ctx.service, ctx.provider, body, signature);
    expect(ctx.service.anomalies().filter((a) => a.kind === "NOTIFICATION_NOT_CONFIRMED")).toHaveLength(1);
  });

  it("un échec annoncé doit aussi être confirmé", async () => {
    const { body, signature } = ctx.provider.signedWebhook(makeEvent({ providerEventId: "evt_f", type: "payment.failed" }));
    expect((await receiveNotification(ctx.service, ctx.provider, body, signature)).status).toBe("ANOMALY");
    expect(ctx.service.get("pay_1")?.status).toBe("PENDING");
    ctx.provider.setStatus(REF, { state: "FAILED" });
    expect((await receiveNotification(ctx.service, ctx.provider, body, signature)).status).toBe("APPLIED");
    expect(ctx.service.get("pay_1")?.status).toBe("FAILED");
  });

  it("remboursements et contestations annoncés partent en revue humaine, jamais appliqués automatiquement", async () => {
    ctx.provider.setStatus(REF, { state: "SUCCEEDED", amount: 100_000, currency: "XOF" });
    const ok = ctx.provider.signedWebhook(makeEvent());
    await receiveNotification(ctx.service, ctx.provider, ok.body, ok.signature);
    const refund = ctx.provider.signedWebhook(makeEvent({ providerEventId: "evt_r", type: "payment.refunded", amount: 50_000, sequence: 2 }));
    const out = await receiveNotification(ctx.service, ctx.provider, refund.body, refund.signature);
    expect(out).toMatchObject({ status: "ANOMALY", anomaly: { kind: "NOTIFICATION_NOT_CONFIRMED" } });
    expect(ctx.service.get("pay_1")?.refundedAmount).toBe(0);
  });

  it("une mauvaise authentification est rejetée avant tout appel à l'API", async () => {
    const out = await receiveNotification(ctx.service, ctx.provider, JSON.stringify(makeEvent()), "faux");
    expect(out).toEqual({ status: "REJECTED", code: "INVALID_SIGNATURE" });
  });
});

describe("authentification forte : traitement direct", () => {
  it("n'interroge pas l'API et applique le webhook signé", async () => {
    const { provider, service, ledger } = setup(false);
    const { body, signature } = provider.signedWebhook(makeEvent());
    const out = await receiveNotification(service, provider, body, signature);
    expect(out.status).toBe("APPLIED");
    expect(ledger.list()).toHaveLength(1);
  });
});
