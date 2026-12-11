import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "../provider.js";
import { UnitechPayProvider } from "./unitechpay.js";

const KEY = "test-unitechpay-key";
const BASE = "https://api.unitech.sn/api.php";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sign(fields: { event: string; reference: string; amount: string; status: string; signed_at: string }): string {
  const canonical = `${fields.event}|${fields.reference}|${fields.amount}|${fields.status}|${fields.signed_at}`;
  return createHmac("sha256", KEY).update(canonical).digest("hex");
}

function webhook(overrides: Record<string, unknown> = {}, signedAt = "1700000000") {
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
  it("initie un paiement Wave et renvoie l'URL + le transaction_id du prestataire", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, data: { transaction_id: "TX-42", payment_url: "https://pay.unitech.sn/TX-42" } }),
    );
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl });
    const result = await provider.initiatePayment({
      amount: 12500,
      currency: "XOF",
      reference: "order_1",
      description: "Commande",
      customer: { name: "Awa", email: "awa@example.test", phone: "+221 77 123 45 67" },
      returnUrl: "https://boutique.test/commandes/order_1",
    });
    expect(result).toEqual({ paymentUrl: "https://pay.unitech.sn/TX-42", providerTransactionId: "TX-42" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}?action=create_wave_payment`);
    expect(init).toMatchObject({ method: "POST", headers: expect.objectContaining({ Authorization: `Bearer ${KEY}` }) });
    expect(JSON.parse(init!.body as string)).toMatchObject({ amount: 12500, customer_number: "+221771234567" });
  });

  it("refuse d'initier sans téléphone et sur une réponse sans URL", async () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn() });
    await expect(
      provider.initiatePayment({ amount: 1, currency: "XOF", reference: "o", description: "d", customer: { name: "n", email: "e" }, returnUrl: "u" }),
    ).rejects.toThrow(/téléphone/);

    const bad = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ success: false })) });
    await expect(
      bad.initiatePayment({ amount: 1, currency: "XOF", reference: "o", description: "d", customer: { name: "n", email: "e", phone: "770000000" }, returnUrl: "u" }),
    ).rejects.toThrow(/invalide/);
  });

  it("vérifie la signature HMAC et traduit une réussite", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const event = provider.verifyAndParse(webhook(), undefined);
    expect(event).toMatchObject({
      type: "payment.succeeded",
      providerReference: "TX-42",
      amount: 12500,
      currency: "XOF",
      sequence: 1700000000,
      providerEventId: "TX-42-payment_completed",
    });
    expect(event.occurredAt).toBe(new Date(1700000000 * 1000).toISOString());
  });

  it("rejette une signature invalide, un corps malformé et un événement inconnu", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const tampered = JSON.parse(webhook()) as Record<string, unknown>;
    tampered["amount"] = "99999";
    expect(() => provider.verifyAndParse(JSON.stringify(tampered), undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse("pas du json", undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse(JSON.stringify({ event: "x" }), undefined)).toThrow(ProviderError);
    expect(() => provider.verifyAndParse(webhook({ event: "payment_unknown" }), undefined)).toThrow(/non géré/);
  });

  it("traduit un paiement expiré en échec", () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE });
    const event = provider.verifyAndParse(webhook({ event: "payment_expired", status: "expired" }), undefined);
    expect(event.type).toBe("payment.failed");
  });

  it("interroge les transactions : succès avec montant, échec, et PENDING si le montant manque", async () => {
    const row = (status: string, amount?: string) =>
      new UnitechPayProvider({
        apiKey: KEY,
        baseUrl: BASE,
        fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ data: [{ transaction_id: "TX-42", status, ...(amount ? { amount } : {}) }] })),
      });
    expect(await row("completed", "12500").fetchStatus("TX-42")).toEqual({ state: "SUCCEEDED", amount: 12500, currency: "XOF" });
    expect(await row("failed").fetchStatus("TX-42")).toEqual({ state: "FAILED" });
    expect(await row("completed").fetchStatus("TX-42")).toEqual({ state: "PENDING" });
    expect(await row("pending").fetchStatus("TX-42")).toEqual({ state: "PENDING" });
    expect(await row("completed", "12500").fetchStatus("INCONNU")).toEqual({ state: "PENDING" });
  });

  it("ne laisse jamais remonter une erreur réseau (PENDING)", async () => {
    const provider = new UnitechPayProvider({ apiKey: KEY, baseUrl: BASE, fetchImpl: vi.fn().mockRejectedValue(new Error("offline")) });
    await expect(provider.fetchStatus("TX-42")).resolves.toEqual({ state: "PENDING" });
  });
});
