import { describe, expect, it } from "vitest";
import { Inventory } from "@nakul/inventory";
import { Ledger } from "@nakul/ledger";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { Marketplace, seedDev, DEV_PASSWORD } from "./index.js";

/** Environnement financier : fenêtre de retour courte (1 j) et seuil quatre yeux bas pour exercer tous les chemins. */
function setup() {
  let t = 1_000_000;
  const provider = new FakeProvider("s");
  const payments = new PaymentService(new Ledger(), provider);
  const inventory = new Inventory();
  const audit: Array<{ actor: string; action: string; subject: string; detail: string }> = [];
  const m = new Marketplace({
    now: () => t, inventory, payments, commissionBps: 1000, deliveryFeeMinor: 2000, currency: "XOF",
    paymentTtlMinutes: 15, sessionTtlMs: 3_600_000, providerPrefix: "fake",
    returnWindowDays: 1, settlementApprovalThresholdMinor: 1000, minPayoutMinor: 0,
    audit: (e) => audit.push(e),
  });
  const seed = seedDev(m, inventory);
  const login = (email: string) => { const r = m.login(email, DEV_PASSWORD); if (!r.ok) throw new Error(`login ${email}`); return r.value.user; };  const pay = (orderId: string, amount: number) => {
    const { body, signature } = provider.signedWebhook({ providerEventId: `e_${orderId}`, type: "payment.succeeded", providerReference: `fake_${orderId}`, amount, currency: "XOF", sequence: 1, occurredAt: "2026-01-01T00:00:00Z" });
    const out = payments.handleWebhook(body, signature);
    if (out.status === "APPLIED") m.applyEffects(out.effects);
  };
  const ledger = payments.ledger;
  return { m, payments, inventory, ledger, seed, login, pay, audit, tick: (ms: number) => { t += ms; } };
}
const addr = { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" };
const DAY = 86_400_000;
const get = <T,>(r: { ok: true; value: T } | { ok: false; code: string; message: string }): T => { if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.value; };

function sale(env: ReturnType<typeof setup>) {
  const buyer = env.login("acheteur@nakul.test");
  const p = env.m.listProducts({ search: "Canapé" }).items[0]!;
  const o = get(env.m.checkout(buyer, { items: [{ productId: p.id, quantity: 1 }], address: addr, idempotencyKey: `k-${Math.random().toString(36).slice(2)}-xx` })).order;
  env.pay(o.id, o.totalMinor);
  return { buyer, orderId: o.id, parcelId: o.parcels[0]!.id, product: p, totalMinor: o.totalMinor };
}

/** Mène un colis jusqu'à la livraison (et donc au règlement au registre). */
async function deliver(env: ReturnType<typeof setup>, parcelId: string) {
  const s1 = env.login("vendeur1@nakul.test");
  get(env.m.sellerAction(s1, parcelId, "accept"));
  get(env.m.sellerAction(s1, parcelId, "prepare"));
  get(env.m.sellerAction(s1, parcelId, "ready"));
  for (let i = 0; i < 5; i++) get(await env.m.simulateCarrierStep(parcelId));
  const e = get(env.m.sellerOrder(s1, parcelId)).earnings;
  if (e.basis !== "RECORDED") throw new Error("colis non réglé");
  return { seller: s1, net: e.netMinor };
}

describe("libération des fonds après la fenêtre de retour", () => {
  it("les fonds passent d'« en attente » à « disponibles » seulement après le délai", async () => {
    const env = setup();
    const { parcelId } = sale(env);
    const { seller, net } = await deliver(env, parcelId);
    expect(get(env.m.sellerFinance(seller))).toMatchObject({ pendingMinor: net, availableMinor: 0 });
    // Avant échéance : rien ne bouge même en balayant.
    expect(await env.m.sweep()).toBe(0);
    expect(get(env.m.sellerFinance(seller)).availableMinor).toBe(0);
    env.tick(DAY + 1);
    expect(await env.m.sweep()).toBe(1);
    expect(get(env.m.sellerFinance(seller))).toMatchObject({ pendingMinor: 0, availableMinor: net });
    // Idempotent : un second balayage ne libère rien de plus.
    expect(await env.m.sweep()).toBe(0);
    expect(get(env.m.sellerFinance(seller)).availableMinor).toBe(net);
  });

  it("une réclamation ouverte gèle la libération (motif lisible)", async () => {
    const env = setup();
    const { buyer, parcelId } = sale(env);
    const { seller, net } = await deliver(env, parcelId);
    get(env.m.openClaim(buyer, parcelId, "Article abîmé"));
    env.tick(DAY + 1);
    expect(await env.m.sweep()).toBe(0);
    expect(get(env.m.sellerFinance(seller))).toMatchObject({ pendingMinor: net, availableMinor: 0 });
    expect(get(env.m.sellerFinance(seller)).pendingHoldReasons.some((r) => r.startsWith("claim:"))).toBe(true);
  });
});

describe("lots de reversement vendeur", () => {
  it("un colis ne peut appartenir qu'à un seul lot ; quatre yeux puis transmission et paiement prouvé", async () => {
    const env = setup();
    const { parcelId } = sale(env);
    const { seller, net } = await deliver(env, parcelId);
    env.tick(DAY + 1);
    await env.m.sweep();
    const rows = get(env.m.sellerPayouts(seller));
    expect(rows.eligible.map((r) => r.sellerOrderId)).toContain(parcelId);

    const batch = get(env.m.sellerRequestPayout(seller, [parcelId]));
    expect(batch).toMatchObject({ status: "PENDING_APPROVAL", netMinor: net, itemIds: [parcelId], requiresApproval: true });
    // Double inclusion refusée.
    expect(env.m.sellerRequestPayout(seller, [parcelId])).toMatchObject({ ok: false, code: "NOT_FOUND" });
    // Éligibilité retirée tant que le lot vit.
    expect(get(env.m.sellerPayouts(seller)).eligible.map((r) => r.sellerOrderId)).not.toContain(parcelId);

    const fin = env.login("finance@nakul.test");
    const sellerUser = env.login("vendeur1@nakul.test");
    // Le créateur ne peut pas s'auto-approuver.
    expect(env.m.adminSettlementAction(sellerUser, batch.id, "approve")).toMatchObject({ ok: false, code: "FORBIDDEN" });
    // La machine à états protège l'ordre : transmettre avant approbation est refusé.
    expect(env.m.adminSettlementAction(fin, batch.id, "transmit")).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(get(env.m.adminSettlementAction(fin, batch.id, "approve"))).toMatchObject({ status: "APPROVED", approvedBy: fin.id });
    expect(get(env.m.adminSettlementAction(fin, batch.id, "transmit"))).toMatchObject({ status: "TRANSMITTED", attempts: 1 });
    // « Payé » sans référence prestataire : impossible.
    expect(env.m.adminSettlementAction(fin, batch.id, "markPaid", {})).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const paid = get(env.m.adminSettlementAction(fin, batch.id, "markPaid", { providerReference: "PD-2026-001" }));
    expect(paid).toMatchObject({ status: "PAID", providerReference: "PD-2026-001" });
    expect((paid as { allowedActions: string[] }).allowedActions).toEqual([]);
  });

  it("un profil non financier ne peut ni lire ni agir sur les lots", () => {
    const env = setup();
    const ops = env.login("operations@nakul.test");
    expect(env.m.adminSettlements(ops)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(env.m.adminSettlementAction(ops, "sbt_inconnu", "cancel")).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

describe("préparation de remboursement", () => {
  it("inverse la répartition vendeur/commission et re-crédite les fonds clients, sans jamais rembourser", async () => {
    const env = setup();
    const { orderId, parcelId } = sale(env);
    const { net } = await deliver(env, parcelId);
    const fin = env.login("finance@nakul.test");
    expect(env.ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(0);
    const amount = get(env.m.sellerOrder(env.login("vendeur1@nakul.test"), parcelId)).subtotalMinor;
    const r1 = env.m.adminPrepareRefund(fin, parcelId, amount, "Article non conforme");
    expect(r1.ok).toBe(true);
    if (!r1.ok) throw new Error(r1.message);
    expect(r1.value).toMatchObject({ kind: "RESERVED", amountMinor: amount });
    // Les fonds clients sont de nouveau disponibles pour le remboursement prestataire…
    expect(env.ledger.balance("CUSTOMER_FUNDS_HELD", orderId)).toBe(amount);
    // …et la part vendeur a été reprise (le colis était réglé à net).
    expect(env.ledger.balance("SELLER_PENDING", env.seed.stores[0]!.id)).toBeLessThan(net);
    // Le paiement n'est PAS marqué remboursé : c'est le prestataire qui confirmera.
    expect(env.payments.get(`pay_${orderId}`)?.refundedAmount).toBe(0);
    // Rejouer la préparation est idempotent (pas de double reprise des fonds).
    const r2 = env.m.adminPrepareRefund(fin, parcelId, amount, "Article non conforme");
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error(r2.message);
    expect(r2.value).toMatchObject({ kind: "RESERVED", replayed: true });
    // Au-delà du périmètre articles : refusé (les frais de livraison sont hors périmètre).
    expect(env.m.adminPrepareRefund(fin, parcelId, 10_000_000, "Trop")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("rapprochement prestataire", () => {
  it("classe les écarts, gèle les commandes concernées, puis les libère après résolution", async () => {
    const env = setup();
    const a = sale(env);
    const b = sale(env);
    const fin = env.login("finance@nakul.test");
    const pA = env.payments.get(`pay_${a.orderId}`)!;
    const pB = env.payments.get(`pay_${b.orderId}`)!;

    // Relevé : le paiement A correspond, le paiement B est absent, une capture inconnue s'ajoute.
    const run = get(env.m.adminReconcile(fin, {
      provider: "fake",
      periodStart: 0,
      periodEnd: 5_000_000,
      lines: [
        { providerReference: pA.providerReference, kind: "CAPTURE", amountMinor: pA.amount, currency: "XOF", occurredAt: 1_000_000 },
        { providerReference: "fake_inconnu", kind: "CAPTURE", amountMinor: 5000, currency: "XOF", occurredAt: 1_000_000 },
      ],
    }));
    expect(run.summary.total).toBe(3);
    expect(run.summary.byStatus.MATCHED).toBe(1);
    expect(run.summary.byStatus.INTERNAL_ONLY).toBe(1);
    expect(run.summary.byStatus.PROVIDER_ONLY).toBe(1);
    expect(run.summary.intact).toBe(false);
    // La commande B (écart interne) est gelée ; A ne l'est pas.
    expect(get(env.m.orderHolds(fin, b.orderId)).holds).toContain("reconciliation");
    expect(get(env.m.orderHolds(fin, a.orderId)).holds).not.toContain("reconciliation");

    // Résolution des deux écarts → le run devient intact et le gel tombe.
    get(env.m.adminReconciliationResolve(fin, run.id, pB.providerReference, "CAPTURE", "ACCEPT_INTERNAL", "Capture confirmée au relevé bancaire"));
    const resolved = get(env.m.adminReconciliationResolve(fin, run.id, "fake_inconnu", "CAPTURE", "ACCEPT_PROVIDER", "Ligne d'un autre compte, hors périmètre"));
    expect(resolved.summary.intact).toBe(true);
    expect(get(env.m.orderHolds(fin, b.orderId)).holds).not.toContain("reconciliation");
  });

  it("résolution exige un motif et une action reconnue", () => {
    const env = setup();
    const a = sale(env);
    const fin = env.login("finance@nakul.test");
    const p = env.payments.get(`pay_${a.orderId}`)!;
    const run2 = get(env.m.adminReconcile(fin, {
      provider: "fake", periodStart: 0, periodEnd: 5_000_000,
      lines: [{ providerReference: p.providerReference, kind: "CAPTURE", amountMinor: p.amount + 1, currency: "XOF", occurredAt: 1 }],
    }));
    expect(run2.summary.byStatus.AMOUNT_MISMATCH).toBe(1);
    expect(env.m.adminReconciliationResolve(fin, run2.id, p.providerReference, "CAPTURE", "ACCEPT_INTERNAL", "x")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(env.m.adminReconciliationResolve(fin, run2.id, p.providerReference, "CAPTURE", "N_IMPORTE_QUOI", "motif valable")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});
