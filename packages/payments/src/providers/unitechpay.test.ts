import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "../provider.js";
import { UNITECHPAY_DEFAULT_BASE_URL, UnitechPayProvider } from "./unitechpay.js";

const KEY = "sk_test_unit_1234567890abcdef";
const BASE = UNITECHPAY_DEFAULT_BASE_URL;
const CHECKOUT_ID = "9e80f6fc2dc4bb0c5e187f0ac18a16f7a4578b79cadd3a3f";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sign(fields: { event: string; reference: string; amount: string; status: string; signed_at: string }): string {
  return createHmac("sha256", KEY)
    .update(`${fields.event}|${fields.reference}|${fields.amount}|${fields.status}|${fields.signed_at}`)
    .digest("hex");
}

function checkoutWebhook(overrides: Record<string, unknown> = {}, signedAt = "1700000000") {
  const fields = {
    event: "payment_updated",
    transaction_reference: "wave_6b07146118a48_1795626081",
    status: "completed",
    amount: "5000",
    order_amount: "5000",
    customer_fee: "0",
    fees_payer: "merchant",
    currency: "XOF",
    checkout_id: CHECKOUT_ID,
    order_reference: "order_1",
    signed_at: signedAt,
    ...overrides,
  };
  const signature = sign({
    event: String(fields.event),
    reference: String(fields.transaction_reference),
    amount: String(fields.amount),
    status: String(fields.status),
    signed_at: String(fields.signed_at),
  });
  return JSON.stringify({ ...fields, signature });
}

function directWebhook(overrides: Record<string, unknown> = {}, signedAt = "1700000000") {
  const fields = {
    event: "payment_completed",
    reference: "order_1",
    amount: "12500",
    status: "completed",
    signed_at: signedAt,
    transaction_id: "TX-42",
    ...overrides,
  };
  const signature = sign({
    event: String(fields.event),
    reference: String(fields.reference),
    amount: String(fields.amount),
    status: String(fields.status),
    signed_at: String(fields.signed_at),
  });
  return JSON.stringify({ ...fields, signature });
}

describe("UnitechPayProvider", () => {
  it("initie une page de paiement hébergée (create_checkout) sans exiger de téléphone", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        success: true,
        data: {
          checkout_id: CHECKOUT_ID,
          checkout_url: `https://unitechpay.com/checkout/${CHECKOUT_ID}`,
          status: "open",
          amount: 12500,
          currency: "XOF",
          order_reference: "order_1",
          fees_payer: "customer",
          sandbox: true,
        },
      }),
    );
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, feesPayer: "customer", fetchImpl });
    const result = await provider.initiatePayment({
      amount: 12500,
      currency: "XOF",
      reference: "order_1",
      description: "Commande",
      customer: { name: "Awa", email: "awa@example.test", phone: "+221 77 123 45 67" },
      returnUrl: "https://boutique.test/commandes/order_1",
    });
    expect(result).toEqual({ paymentUrl: `https://unitechpay.com/checkout/${CHECKOUT_ID}`, providerTransactionId: CHECKOUT_ID });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}?action=create_checkout`);
    expect(init).toMatchObject({ method: "POST", headers: expect.objectContaining({ Authorization: `Bearer ${KEY}` }) });
    expect(JSON.parse(init!.body as string)).toMatchObject({
      amount: 12500,
      order_reference: "order_1",
      success_url: "https://boutique.test/commandes/order_1",
      cancel_url: "https://boutique.test/commandes/order_1",
      customer_name: "Awa",
      customer_email: "awa@example.test",
      customer_phone: "+221771234567",
      fees_payer: "customer",
    });
  });

  it("en mode direct, crée un paiement Wave avec le numéro nettoyé", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, data: { transaction_id: 42, payment_url: "https://pay.wave.com/c/cos-42" } }),
    );
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, mode: "direct", fetchImpl });
    const result = await provider.initiatePayment({
      amount: 5000,
      currency: "XOF",
      reference: "order_1",
      description: "Commande",
      customer: { name: "Awa", email: "awa@example.test", phone: "77 123 45 67" },
      returnUrl: "https://boutique.test/commandes/order_1",
    });
    expect(result).toEqual({ paymentUrl: "https://pay.wave.com/c/cos-42", providerTransactionId: "42" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(`${BASE}?action=create_wave_payment`);
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string)).toMatchObject({ customer_number: "771234567" });
  });

  it("refuse d'initier sans téléphone en mode direct et sur une réponse sans URL", async () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, mode: "direct", fetchImpl: vi.fn() });
    await expect(
      provider.initiatePayment({ amount: 1, currency: "XOF", reference: "o", description: "d", customer: { name: "n", email: "e" }, returnUrl: "u" }),
    ).rejects.toThrow(/téléphone/);

    const bad = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ success: false, message: "Montant invalide" })) });
    await expect(
      bad.initiatePayment({ amount: 1, currency: "XOF", reference: "o", description: "d", customer: { name: "n", email: "e" }, returnUrl: "u" }),
    ).rejects.toThrow(/Montant invalide/);
  });

  it("enregistre le webhook via configure_webhook", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ success: true }));
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl });
    await provider.configureWebhook("https://api.nakul.test/webhooks/payments");
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(`${BASE}?action=configure_webhook`);
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string)).toEqual({ webhook_url: "https://api.nakul.test/webhooks/payments" });
  });

  it("vérifie la signature canonique et traduit un checkout completed", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const event = provider.verifyAndParse(checkoutWebhook(), undefined);
    expect(event).toMatchObject({
      type: "payment.succeeded",
      providerReference: CHECKOUT_ID,
      amount: 5000,
      currency: "XOF",
      sequence: 1700000000,
      occurredAt: new Date(1700000000 * 1000).toISOString(),
    });
  });

  it("accepte la signature du corps brut via l'en-tête X-UnitechPay-Signature", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const body = checkoutWebhook();
    const header = createHmac("sha256", KEY).update(body).digest("hex");
    expect(provider.verifyAndParse(body, header)).toMatchObject({ type: "payment.succeeded", providerReference: CHECKOUT_ID });
  });

  it("utilise order_amount quand la signature porte sur order_amount (frais payés par le client)", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const fields = {
      event: "payment_updated",
      reference: "wave_6b07146118a48_1795626081",
      amount: "5175",
      order_amount: "5000",
      status: "completed",
      signed_at: "1700000000",
      transaction_reference: "wave_6b07146118a48_1795626081",
      checkout_id: CHECKOUT_ID,
      customer_fee: "175",
      fees_payer: "customer",
    };
    const signature = sign({ event: fields.event, reference: fields.reference, amount: fields.order_amount, status: fields.status, signed_at: fields.signed_at });
    expect(provider.verifyAndParse(JSON.stringify({ ...fields, signature }), undefined).amount).toBe(5000);
  });

  it("ignore un montant non signé même si la signature canonique porte sur order_amount", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const fields = {
      event: "payment_updated",
      reference: "wave_6b07146118a48_1795626081",
      amount: "999999",
      order_amount: "5000",
      status: "completed",
      signed_at: "1700000000",
      transaction_reference: "wave_6b07146118a48_1795626081",
      checkout_id: CHECKOUT_ID,
      fees_payer: "customer",
    };
    const signature = sign({ event: fields.event, reference: fields.reference, amount: fields.order_amount, status: fields.status, signed_at: fields.signed_at });
    expect(provider.verifyAndParse(JSON.stringify({ ...fields, signature }), undefined).amount).toBe(5000);
    expect(provider.requiresApiConfirmation).toBe(true);
  });

  it("vérifie la signature canonique d'un webhook direct (payment_completed)", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, mode: "direct" });
    expect(provider.verifyAndParse(directWebhook(), undefined)).toMatchObject({
      type: "payment.succeeded",
      providerReference: "TX-42",
      amount: 12500,
      providerEventId: "TX-42-payment_completed-completed-1700000000",
    });
  });

  it("rejette une signature invalide, un corps malformé et un événement inconnu", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const tampered = JSON.parse(checkoutWebhook()) as Record<string, unknown>;
    tampered["amount"] = "99999";
    expect(() => provider.verifyAndParse(JSON.stringify(tampered), undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse(checkoutWebhook(), undefined)).not.toThrow();
    expect(() => provider.verifyAndParse("pas du json", undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse(JSON.stringify({ event: "x" }), undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse(checkoutWebhook({ event: "payment_unknown", status: "completed" }), undefined)).toThrow(/non géré/);
    expect(() => provider.verifyAndParse(checkoutWebhook({ status: "pending" }), undefined)).toThrow(/Statut/);
  });

  it("traduit les échecs et expirations en payment.failed", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    expect(provider.verifyAndParse(checkoutWebhook({ status: "failed" }), undefined).type).toBe("payment.failed");
    expect(provider.verifyAndParse(checkoutWebhook({ event: "payment_expired", status: "expired" }), undefined).type).toBe("payment.failed");
    expect(provider.verifyAndParse(directWebhook({ event: "payment_failed", status: "failed" }), undefined).type).toBe("payment.failed");
  });

  it("interroge ?action=checkout pour confirmer un paiement hébergé", async () => {
    const provider = (data: unknown) =>
      new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ success: true, data })) });
    expect(await provider({ checkout_id: CHECKOUT_ID, status: "completed", amount: 5000, order_amount: 5000 }).fetchStatus(CHECKOUT_ID)).toEqual({
      state: "SUCCEEDED", amount: 5000, currency: "XOF",
    });
    expect(await provider({ checkout_id: CHECKOUT_ID, status: "open" }).fetchStatus(CHECKOUT_ID)).toEqual({ state: "PENDING" });
    expect(await provider({ checkout_id: CHECKOUT_ID, status: "failed" }).fetchStatus(CHECKOUT_ID)).toEqual({ state: "FAILED" });
    expect(await provider({ checkout_id: CHECKOUT_ID, status: "completed" }).fetchStatus(CHECKOUT_ID)).toEqual({ state: "PENDING" });
  });

  it("retombe sur ?action=transactions pour une référence directe", async () => {
    const row = (status: string, amount?: string) =>
      new UnitechPayProvider({
        apiKey: KEY,
        baseUrl: BASE,
        mode: "direct",
        fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ data: [{ transaction_id: "TX-42", status, ...(amount ? { amount } : {}) }] })),
      });
    expect(await row("completed", "12500").fetchStatus("TX-42")).toEqual({ state: "SUCCEEDED", amount: 12500, currency: "XOF" });
    expect(await row("failed").fetchStatus("TX-42")).toEqual({ state: "FAILED" });
    expect(await row("pending").fetchStatus("TX-42")).toEqual({ state: "PENDING" });
    expect(await row("completed", "12500").fetchStatus("INCONNU")).toEqual({ state: "PENDING" });
  });

  it("ne laisse jamais remonter une erreur réseau (PENDING)", async () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn().mockRejectedValue(new Error("offline")) });
    await expect(provider.fetchStatus(CHECKOUT_ID)).resolves.toEqual({ state: "PENDING" });
  });
});
