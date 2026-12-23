import { FakeCarrier, ShipmentService } from "@nakul/fulfillment";
import { OperationsCenter } from "@nakul/operations";
import { FakeProvider, PaymentService } from "@nakul/payments";
import { Ledger } from "@nakul/ledger";
import { describe, expect, it } from "vitest";
import { createApp, signToken, verifyToken } from "./index.js";

const NOW = Date.UTC(2026, 9, 11, 12);
const SECRET = "token-secret";
const tok = (id: string, role: "SUPPORT" | "FINANCE" | "ADMIN", exp = NOW + 3_600_000) => signToken({ id, role }, SECRET, exp);

function setup(maxBodyBytes?: number) {
  const provider = new FakeProvider("psp-secret");
  const payments = new PaymentService(new Ledger(), provider);
  payments.initiate({ paymentId: "pay1", orderId: "o1", amount: 100_000, currency: "XOF", providerReference: "ref1", now: NOW, ttlMinutes: 15 });
  const shipments = new ShipmentService(new FakeCarrier("carrier-secret"));
  const ops = new OperationsCenter(() => NOW);
  const app = createApp({ payments, paymentProvider: provider, shipments, ops, tokenSecret: SECRET, now: () => NOW, ...(maxBodyBytes ? { maxBodyBytes } : {}) });
  const call = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    app.handle({
      method, path,
      headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
      rawBody: opts.raw ?? (opts.body === undefined ? "" : JSON.stringify(opts.body)),
    });
  return { provider, payments, shipments, ops, app, call };
}

describe("jetons", () => {
  it("valides, expirés, falsifiés, rôle inconnu", () => {
    const t = tok("u1", "FINANCE");
    expect(verifyToken(t, SECRET, NOW)).toEqual({ id: "u1", role: "FINANCE" });
    expect(verifyToken(t, SECRET, NOW + 3_600_001)).toBeNull();
    expect(verifyToken(t, "autre", NOW)).toBeNull();
    const [p, s] = t.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ sub: "u1", role: "ADMIN", exp: NOW + 1e9 })).toString("base64url");
    expect(verifyToken(`${forged}.${s}`, SECRET, NOW)).toBeNull();
    expect(verifyToken(`${p}x.${s}`, SECRET, NOW)).toBeNull();
    expect(verifyToken(signToken({ id: "u", role: "ROOT" as never }, SECRET, NOW + 1000), SECRET, NOW)).toBeNull();
    expect(verifyToken(undefined, SECRET, NOW)).toBeNull();
    expect(verifyToken("n'importe quoi", SECRET, NOW)).toBeNull();
  });
});

describe("webhooks paiement", () => {
  const ev = (provider: FakeProvider, id: string, amount: number, type: "payment.succeeded" = "payment.succeeded") =>
    provider.signedWebhook({ providerEventId: id, type, providerReference: "ref1", amount, currency: "XOF", sequence: 1, occurredAt: new Date(NOW).toISOString() });

  it("signature valide : appliqué ; rejeu : acquitté sans second effet", async () => {
    const { provider, call, payments } = setup();
    const { body, signature } = ev(provider, "e1", 100_000);
    expect(await call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } })).toMatchObject({ status: 200, body: { status: "APPLIED" } });
    expect(await call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } })).toMatchObject({ status: 200, body: { status: "DUPLICATE" } });
    expect(payments.ledger.list()).toHaveLength(1);
  });
  it("signature invalide ou absente : 401 ; corps mal formé : 400", async () => {
    const { provider, call, payments } = setup();
    const { body } = ev(provider, "e1", 100_000);
    expect((await call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": "00" } })).status).toBe(401);
    expect((await call("POST", "/webhooks/payments", { raw: body })).status).toBe(401);
    expect((await call("POST", "/webhooks/payments", { raw: "pas du json", headers: { "x-signature": provider.signRaw("pas du json") } })).status).toBe(400);
    expect(payments.ledger.list()).toHaveLength(0);
  });
  it("montant erroné : acquitté mais un cas P1 est ouvert dans le Centre d'opérations", async () => {
    const { provider, call, ops } = setup();
    const { body, signature } = ev(provider, "e1", 1_000);
    expect(await call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } })).toMatchObject({ status: 200, body: { status: "ANOMALY" } });
    const [c] = ops.queue({ id: "a", role: "ADMIN" });
    expect(c).toMatchObject({ source: "PAYMENT", kind: "AMOUNT_MISMATCH", severity: "P1", orderId: "o1" });
    // Un second webhook ne duplique pas le cas.
    await call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } });
    expect(ops.queue({ id: "a", role: "ADMIN" })).toHaveLength(1);
  });
  it("méthode non autorisée : 405", async () => {
    expect((await setup().call("GET", "/webhooks/payments")).status).toBe(405);
  });
});

describe("webhook transporteur", () => {
  it("signature invalide : 401 et aucun cas ouvert", async () => {
    const { call, ops } = setup();
    expect((await call("POST", "/webhooks/carrier", { raw: "{}", headers: { "x-signature": "bad" } })).status).toBe(401);
    expect(ops.queue({ id: "a", role: "ADMIN" })).toHaveLength(0);
  });
});

describe("opérations : authentification et habilitations", () => {
  async function withCase() {
    const s = setup();
    const { body, signature } = s.provider.signedWebhook({ providerEventId: "e1", type: "payment.succeeded", providerReference: "ref1", amount: 5, currency: "XOF", sequence: 1, occurredAt: new Date(NOW).toISOString() });
    await s.call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } });
    return { ...s, caseId: s.ops.queue({ id: "a", role: "ADMIN" })[0]!.id };
  }
  it("sans jeton, jeton expiré ou falsifié : 401", async () => {
    const { call } = setup();
    expect((await call("GET", "/ops/queue")).status).toBe(401);
    expect((await call("GET", "/ops/queue", { token: tok("u", "ADMIN", NOW - 1) })).status).toBe(401);
    expect((await call("GET", "/ops/queue", { token: "x.y" })).status).toBe(401);
  });
  it("la file est filtrée par rôle ; le support ne voit pas les paiements", async () => {
    const { call } = await withCase();
    expect((await call("GET", "/ops/queue", { token: tok("f", "FINANCE") })).body).toHaveLength(1);
    expect((await call("GET", "/ops/queue", { token: tok("s", "SUPPORT") })).body).toHaveLength(0);
  });
  it("parcours complet : prise, résolution motivée, journal intact", async () => {
    const { call, caseId } = await withCase();
    const f = tok("fin1", "FINANCE");
    const id = encodeURIComponent(caseId);
    expect((await call("POST", `/ops/cases/${id}/claim`, { token: tok("s", "SUPPORT") })).status).toBe(403);
    expect((await call("POST", `/ops/cases/${id}/claim`, { token: f })).status).toBe(200);
    expect((await call("POST", `/ops/cases/${id}/claim`, { token: tok("fin2", "FINANCE") })).status).toBe(409);
    expect((await call("POST", `/ops/cases/${id}/resolve`, { token: f, body: { code: "", note: "" } })).status).toBe(400);
    expect(await call("POST", `/ops/cases/${id}/resolve`, { token: f, body: { code: "REFUNDED", note: "Client remboursé" } })).toMatchObject({ status: 200, body: { status: "RESOLVED" } });
    expect((await call("GET", "/ops/audit/verify", { token: tok("a", "ADMIN") })).body).toEqual({ intact: true, firstCorruptedSeq: null });
    expect((await call("GET", "/ops/audit/verify", { token: f })).status).toBe(403);
  });
  it("l'identité vient du jeton, jamais du corps (un faux operatorId est ignoré)", async () => {
    const { call, caseId, ops } = await withCase();
    const id = encodeURIComponent(caseId);
    await call("POST", `/ops/cases/${id}/claim`, { token: tok("fin1", "FINANCE"), body: { operatorId: "admin", role: "ADMIN" } });
    expect(ops.get(caseId)?.assignee).toBe("fin1");
  });
  it("réaffectation réservée aux ADMIN", async () => {
    const { call, caseId } = await withCase();
    const id = encodeURIComponent(caseId);
    expect((await call("POST", `/ops/cases/${id}/reassign`, { token: tok("f", "FINANCE"), body: { operatorId: "f2", role: "FINANCE" } })).status).toBe(403);
    expect((await call("POST", `/ops/cases/${id}/reassign`, { token: tok("a", "ADMIN"), body: { operatorId: "f2", role: "FINANCE" } })).status).toBe(200);
  });
  it("cas inconnu : 404 ; JSON invalide : 400 ; route inconnue : 404 ; mauvaise méthode : 405", async () => {
    const { call } = setup();
    const a = tok("a", "ADMIN");
    expect((await call("POST", "/ops/cases/nope/claim", { token: a })).status).toBe(404);
    expect((await call("POST", "/ops/cases/x/resolve", { token: a, raw: "{pas du json" })).status).toBe(400);
    expect((await call("POST", "/ops/cases/x/resolve", { token: a, raw: "[1]" })).status).toBe(400);
    expect((await call("GET", "/ops/inconnu", { token: a })).status).toBe(404);
    expect((await call("GET", "/ops/cases/x/claim", { token: a })).status).toBe(405);
    expect((await call("GET", "/nope")).status).toBe(404);
  });
});

describe("robustesse", () => {
  it("corps trop volumineux : 413", async () => {
    const { call } = setup(100);
    expect((await call("POST", "/webhooks/payments", { raw: "x".repeat(101) })).status).toBe(413);
  });
  it("erreur interne : 500 sans détail", async () => {
    const s = setup();
    s.payments.anomalies = () => { throw new Error("secret interne"); };
    const { body, signature } = s.provider.signedWebhook({ providerEventId: "e9", type: "payment.succeeded", providerReference: "ref1", amount: 100_000, currency: "XOF", sequence: 1, occurredAt: new Date(NOW).toISOString() });
    const r = await s.call("POST", "/webhooks/payments", { raw: body, headers: { "x-signature": signature } });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("secret interne");
  });
  it("serveur HTTP réel : /health et webhook signé de bout en bout", async () => {
    const s = setup();
    const server = await s.app.listen(0);
    try {
      const port = (server.address() as { port: number }).port;
      const h = await fetch(`http://127.0.0.1:${port}/health`);
      expect(h.status).toBe(200);
      expect(h.headers.get("cache-control")).toBe("no-store");
      const { body, signature } = s.provider.signedWebhook({ providerEventId: "e1", type: "payment.succeeded", providerReference: "ref1", amount: 100_000, currency: "XOF", sequence: 1, occurredAt: new Date(NOW).toISOString() });
      const r = await fetch(`http://127.0.0.1:${port}/webhooks/payments`, { method: "POST", body, headers: { "x-signature": signature } });
      expect(await r.json()).toEqual({ received: true, status: "APPLIED" });
      const u = await fetch(`http://127.0.0.1:${port}/ops/queue`);
      expect(u.status).toBe(401);
    } finally {
      await new Promise((res) => server.close(res));
    }
  });
});

import { RateLimiter, loadConfig, main } from "./index.js";

describe("limitation de débit", () => {
  it("le seau se vide puis se recharge avec le temps (horloge injectée)", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1, () => t);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(1);
    expect(rl.take("b")).toBe(0);
    t += 1000;
    expect(rl.take("a")).toBe(0);
  });
  it("mémoire bornée", () => {
    const rl = new RateLimiter(1, 1, () => 0, 3);
    for (let i = 0; i < 20; i++) rl.take(`k${i}`);
    expect((rl as unknown as { buckets: Map<string, unknown> }).buckets.size).toBeLessThanOrEqual(3);
  });
  it("l'API renvoie 429 avec délai, par IP avant authentification et par opérateur après", async () => {
    let t = NOW;
    const provider = new FakeProvider("psp-secret");
    const ops = new OperationsCenter(() => NOW);
    const app = createApp({
      payments: new PaymentService(new Ledger(), provider), paymentProvider: provider,
      shipments: new ShipmentService(new FakeCarrier("c")), ops, tokenSecret: SECRET, now: () => t,
      limits: { ops: new RateLimiter(2, 0.1, () => t), webhooks: new RateLimiter(1, 0.1, () => t) },
    });
    const req = (path: string, token?: string, ip = "1.1.1.1") => app.handle({ ip, method: path.startsWith("/web") ? "POST" : "GET", path, headers: token ? { authorization: `Bearer ${token}` } : {}, rawBody: "" });
    expect((await req("/ops/queue")).status).toBe(401);
    expect((await req("/ops/queue")).status).toBe(401);
    const blocked = await req("/ops/queue");
    expect(blocked).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED" } } });
    expect((await req("/ops/queue", undefined, "2.2.2.2")).status).toBe(401);
    const a = tok("adm", "ADMIN");
    expect((await req("/ops/queue", a)).status).toBe(200);
    expect((await req("/ops/queue", a)).status).toBe(200);
    expect((await req("/ops/queue", a)).status).toBe(429);
    expect((await req("/webhooks/carrier")).status).not.toBe(429);
    expect((await req("/webhooks/carrier")).status).toBe(429);
  });
});

describe("journal d'accès", () => {
  it("n'enregistre ni corps, ni en-têtes, ni identifiant de cas", async () => {
    const entries: unknown[] = [];
    const s = setup();
    const provider = new FakeProvider("x");
    const app = createApp({ payments: new PaymentService(new Ledger(), provider), paymentProvider: provider, shipments: new ShipmentService(new FakeCarrier("c")), ops: s.ops, tokenSecret: SECRET, now: () => NOW, log: (e) => entries.push(e) });
    await app.handle({ method: "POST", path: "/ops/cases/PAYMENT:abc/claim", headers: { authorization: "Bearer secret-token" }, rawBody: '{"secret":1}' });
    expect(entries).toEqual([{ method: "POST", path: "/ops/cases/:id/claim", status: 401 }]);
    expect(JSON.stringify(entries)).not.toContain("secret");
  });
});

describe("configuration", () => {
  const ok = { TOKEN_SECRET: "t".repeat(32), PSP_WEBHOOK_SECRET: "p".repeat(16), CARRIER_WEBHOOK_SECRET: "c".repeat(16), PORT: "8080" };
  it("valide une configuration complète (factice en dev, UnitechPay en production)", () => {
    expect(loadConfig(ok)).toMatchObject({ port: 8080, production: false, paymentProvider: "fake", unitechPay: null });
    const prod = loadConfig({ ...ok, NODE_ENV: "production", PERSISTENCE: "postgres", DATABASE_URL: "postgres://u:p@localhost:5432/db", PAYMENT_PROVIDER: "unitechpay", UNITECHPAY_API_KEY: "u".repeat(16) });
    expect(prod).toMatchObject({ production: true, paymentProvider: "unitechpay" });
    expect(prod.unitechPay).toMatchObject({
      apiKey: "u".repeat(16),
      baseUrl: "https://api.unitech.sn/api",
      mode: "checkout",
      feesPayer: "merchant",
      webhookUrl: null,
    });
  });
  it("valide le mode, le payeur des frais et l'URL de webhook UnitechPay", () => {
    const base = { ...ok, PAYMENT_PROVIDER: "unitechpay", UNITECHPAY_API_KEY: "sk_test_" + "u".repeat(16) };
    expect(loadConfig({ ...base, UNITECHPAY_MODE: "direct", UNITECHPAY_FEES_PAYER: "customer", UNITECHPAY_WEBHOOK_URL: "https://api.test/webhooks/payments" }).unitechPay)
      .toMatchObject({ mode: "direct", feesPayer: "customer", webhookUrl: "https://api.test/webhooks/payments" });
    expect(() => loadConfig({ ...base, UNITECHPAY_MODE: "autre" })).toThrow(/UNITECHPAY_MODE/);
    expect(() => loadConfig({ ...base, UNITECHPAY_FEES_PAYER: "autre" })).toThrow(/UNITECHPAY_FEES_PAYER/);
    expect(() => loadConfig({ ...base, UNITECHPAY_WEBHOOK_URL: "http://api.test/webhooks/payments" })).toThrow(/UNITECHPAY_WEBHOOK_URL/);
  });
  it("échoue vite sur variable manquante, secret faible, port invalide, secrets identiques, sans révéler les valeurs", () => {
    expect(() => loadConfig({})).toThrow(/TOKEN_SECRET.*PSP_WEBHOOK_SECRET.*CARRIER_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...ok, TOKEN_SECRET: "court-secret-visible" })).toThrow(/au moins 32/);
    try { loadConfig({ ...ok, TOKEN_SECRET: "court-secret-visible" }); } catch (e) { expect((e as Error).message).not.toContain("court-secret-visible"); }
    expect(() => loadConfig({ ...ok, PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadConfig({ ...ok, PSP_WEBHOOK_SECRET: "x".repeat(32), TOKEN_SECRET: "x".repeat(32) })).toThrow(/distincts/);
  });
  it("exige la clé UnitechPay et refuse le prestataire factice en production", () => {
    expect(() => loadConfig({ ...ok, PAYMENT_PROVIDER: "unitechpay" })).toThrow(/UNITECHPAY_API_KEY/);
    expect(() => loadConfig({ ...ok, NODE_ENV: "production" })).toThrow(/fake interdit en production/);
    expect(() => loadConfig({ ...ok, PAYMENT_PROVIDER: "inconnu" })).toThrow(/PAYMENT_PROVIDER/);
  });
  it("le démarrage en production exige UnitechPay ; en dev il démarre avec le prestataire factice", async () => {
    await expect(main({ ...ok, NODE_ENV: "production" })).rejects.toThrow(/fake interdit en production/);
    const server = await main({ ...ok, PORT: "0" });
    await new Promise((r) => server.close(r));
  });
});
