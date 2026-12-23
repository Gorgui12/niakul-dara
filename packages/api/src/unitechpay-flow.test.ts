import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RequestInfo } from "./app.js";
import { loadConfig } from "./config.js";
import { buildApp } from "./main.js";

const KEY = "sk_test_flow_1234567890abcdef";
const CHECKOUT_ID = "9e80f6fc2dc4bb0c5e187f0ac18a16f7a4578b79cadd3a3f";
const TRANSACTION_REFERENCE = "wave_6b07146118a48_1795626081";
const ENV = {
  TOKEN_SECRET: "t".repeat(40),
  PSP_WEBHOOK_SECRET: "p".repeat(20),
  CARRIER_WEBHOOK_SECRET: "c".repeat(20),
  DEV_MODE: "1",
  PAYMENT_PROVIDER: "unitechpay",
  UNITECHPAY_API_KEY: KEY,
  UNITECHPAY_BASE_URL: "https://api.unitech.sn/api",
  UNITECHPAY_MODE: "checkout",
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function signedWebhook(amount: number, orderReference: string, tampered = false): string {
  const signedAt = "1700000000";
  const fields = {
    event: "payment_updated",
    transaction_reference: TRANSACTION_REFERENCE,
    status: "completed",
    amount,
    order_amount: amount,
    customer_fee: 0,
    fees_payer: "merchant",
    currency: "XOF",
    checkout_id: CHECKOUT_ID,
    order_reference: orderReference,
    signed_at: signedAt,
  };
  const canonical = `${fields.event}|${fields.transaction_reference}|${tampered ? amount + 999 : amount}|${fields.status}|${signedAt}`;
  const signature = createHmac("sha256", KEY).update(canonical).digest("hex");
  return JSON.stringify({ ...fields, signature });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("flux UnitechPay de bout en bout (checkout hébergé)", () => {
  it("crée une page de paiement, confirme le webhook signé et passe la commande en PAID", async () => {
    let amount = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes("action=create_checkout")) {
        const body = JSON.parse(String(init?.body)) as { amount: number };
        amount = body.amount;
        return response({
          success: true,
          data: { checkout_id: CHECKOUT_ID, checkout_url: `https://unitechpay.com/checkout/${CHECKOUT_ID}`, status: "open", amount, currency: "XOF", sandbox: true },
        });
      }
      if (url.includes("action=checkout")) {
        return response({ success: true, data: { checkout_id: CHECKOUT_ID, status: "completed", amount, order_amount: amount, currency: "XOF" } });
      }
      return response({ success: false, message: "Action inconnue" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const built = buildApp(loadConfig(ENV));
    let cookie: string | undefined;
    const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const [p, qs] = path.split("?");
      const req: RequestInfo = {
        ip: "1.1.1.1", method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra },
        rawBody: body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body),
      };
      const r = await built.app.handle(req);
      const set = r.headers?.["set-cookie"];
      if (set) cookie = set.startsWith("nd_session=;") ? undefined : set.split(";")[0]!;
      return r;
    };

    expect((await call("POST", "/api/v1/auth/login", { email: "acheteur@nakul.test", password: "dev-password-123" })).status).toBe(200);
    const list = await call("GET", "/api/v1/products?search=Canap");
    const prod = (list.body as { items: Array<{ id: string; priceMinor: number }> }).items[0]!;
    const order = await call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" } }, { "idempotency-key": "unitech-flow-1" });
    expect(order.status).toBe(201);
    expect((order.body as { paymentUrl: string }).paymentUrl).toBe(`https://unitechpay.com/checkout/${CHECKOUT_ID}`);
    const orderId = (order.body as { id: string }).id;

    const forged = await call("POST", "/webhooks/payments", signedWebhook(amount, orderId, true));
    expect(forged.status).toBe(401);

    const webhook = await call("POST", "/webhooks/payments", signedWebhook(amount, orderId));
    expect(webhook.status).toBe(200);
    expect(webhook.body).toMatchObject({ status: "APPLIED" });

    const detail = await call("GET", `/api/v1/orders/${orderId}`);
    expect(detail.body).toMatchObject({ paymentStatus: "SUCCEEDED", parcels: [{ state: "PAID" }] });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("action=checkout&checkout_id="))).toBe(true);
  });
});
