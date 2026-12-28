import { describe, expect, it } from "vitest";
import { buildApp } from "./main.js";
import { loadConfig } from "./config.js";
import type { RequestInfo } from "./app.js";

const env = { TOKEN_SECRET: "t".repeat(40), PSP_WEBHOOK_SECRET: "p".repeat(20), CARRIER_WEBHOOK_SECRET: "c".repeat(20) };
const ORIGIN = "http://localhost:5173";

function client(devMode = true) {
  const built = buildApp(loadConfig({ ...env, ...(devMode ? { DEV_MODE: "1" } : {}) }));
  let cookie: string | undefined;
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}, c = cookie) => {
    const [p, qs] = path.split("?");
    const req: RequestInfo = {
      ip: "1.1.1.1", method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
      headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}), ...extra }, rawBody: body === undefined ? "" : JSON.stringify(body),
    };
    const r = await built.app.handle(req);
    const set = r.headers?.["set-cookie"];
    if (set) cookie = set.startsWith(`nd_session=;`) ? undefined : set.split(";")[0]!;
    return r as { status: number; body: any; headers?: Record<string, string> };
  };
  const as = async (email: string) => {
    const who = client2(built);
    await who.call("POST", "/api/v1/auth/login", { email, password: "dev-password-123" });
    return who;
  };
  return { ...built, call, as };
}
function client2(built: ReturnType<typeof buildApp>) {
  let cookie: string | undefined;
  return {
    async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
      const [p, qs] = path.split("?");
      const r = await built.app.handle({ ip: "2.2.2.2", method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")), headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra }, rawBody: body === undefined ? "" : JSON.stringify(body) });
      const set = r.headers?.["set-cookie"];
      if (set) cookie = set.split(";")[0]!;
      return r as { status: number; body: any; headers?: Record<string, string> };
    },
  };
}
const addr = { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" };

describe("API boutique", () => {
  it("catalogue public sans connexion ; produit inconnu = 404", async () => {
    const c = client();
    const r = await c.call("GET", "/api/v1/products?search=lit");
    expect(r.status).toBe(200);
    expect(r.body.items[0].title).toContain("Lit");
    expect((await c.call("GET", "/api/v1/products/inconnu")).status).toBe(404);
  });
  it("taxonomie publique : catégories à deux niveaux, détail, filtres d'attributs et marque par l'URL", async () => {
    const c = client();
    const roots = (await c.call("GET", "/api/v1/categories")).body.filter((x: { parentId: string | null }) => x.parentId === null);
    expect(roots.length).toBeGreaterThanOrEqual(10);
    const d = await c.call("GET", "/api/v1/categories/telephones-electronique");
    expect(d.status).toBe(200);
    expect(d.body.children.map((x: { slug: string }) => x.slug)).toContain("smartphones");
    expect((await c.call("GET", "/api/v1/categories/rayon-inconnu")).status).toBe(404);
    const f = await c.call("GET", "/api/v1/products?category=telephones-electronique&attr.storage=128%20Go");
    expect(f.body.items.map((p: { title: string }) => p.title)).toEqual(["Smartphone 128 Go"]);
    expect(f.body.facets.attributes.length).toBeGreaterThan(0);
    expect((await c.call("GET", "/api/v1/products?category=telephones-electronique&brand=Sahel%20Mobile")).body.total).toBe(2);
    const tax = (await c.call("GET", "/api/v1/taxonomy")).body;
    expect(tax.find((n: { id: string }) => n.id === "smartphones").attributes.some((a: { key: string }) => a.key === "storage")).toBe(true);
  });
  it("gestion des catégories : 401 anonyme, 403 hors personnel autorisé, succès modérateur avec motif", async () => {
    const c = client();
    expect((await c.call("GET", "/api/v1/admin/categories")).status).toBe(401);
    const buyer = await c.as("acheteur@nakul.test");
    expect((await buyer.call("PATCH", "/api/v1/admin/categories/salon", { order: 3 }, { origin: ORIGIN })).status).toBe(403);
    const support = await c.as("support@nakul.test");
    expect((await support.call("PATCH", "/api/v1/admin/categories/salon", { order: 3 }, { origin: ORIGIN })).status).toBe(403);
    const mod = await c.as("moderateur@nakul.test");
    expect((await mod.call("PATCH", "/api/v1/admin/categories/salon", { active: false }, { origin: ORIGIN })).status).toBe(400);
    const done = await mod.call("PATCH", "/api/v1/admin/categories/jeux-video", { active: false, reason: "Rayon suspendu" }, { origin: ORIGIN });
    expect(done.status).toBe(200);
    expect((await mod.call("POST", "/api/v1/admin/categories", { name: "Tablettes", parentId: "telephones-electronique" }, { origin: ORIGIN })).status).toBe(201);
    const list = (await mod.call("GET", "/api/v1/admin/categories")).body;
    expect(list.canManage).toBe(true);
    expect(list.items.find((x: { id: string }) => x.id === "jeux-video").active).toBe(false);
  });
  it("cookie de session HttpOnly + SameSite ; /auth/me ; déconnexion", async () => {
    const c = client();
    const r = await c.call("POST", "/api/v1/auth/login", { email: "acheteur@nakul.test", password: "dev-password-123" });
    expect(r.status).toBe(200);
    expect(r.headers!["set-cookie"]).toMatch(/HttpOnly/);
    expect(r.headers!["set-cookie"]).toMatch(/SameSite=Lax/);
    expect(JSON.stringify(r.body)).not.toMatch(/hash|salt|password/i);
    expect((await c.call("GET", "/api/v1/auth/me")).body.user.role).toBe("BUYER");
    await c.call("POST", "/api/v1/auth/logout");
    expect((await c.call("GET", "/api/v1/auth/me")).status).toBe(401);
  });
  it("mauvais mot de passe : 401 générique ; rate limit sur les tentatives", async () => {
    const c = client();
    const r = await c.call("POST", "/api/v1/auth/login", { email: "acheteur@nakul.test", password: "faux" });
    expect(r.status).toBe(401);
    let last = 0;
    for (let i = 0; i < 15; i++) last = (await c.call("POST", "/api/v1/auth/login", { email: "x@y.fr", password: "faux" })).status;
    expect(last).toBe(429);
  });
  it("CSRF : une requête qui modifie depuis une origine inconnue est refusée", async () => {
    const c = client();
    const r = await c.call("POST", "/api/v1/auth/login", { email: "acheteur@nakul.test", password: "dev-password-123" }, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
    const ok = await c.call("GET", "/api/v1/products", undefined, { origin: ORIGIN });
    expect(ok.headers!["access-control-allow-origin"]).toBe(ORIGIN);
    expect(ok.headers!["access-control-allow-credentials"]).toBe("true");
    const bad = await c.call("GET", "/api/v1/products", undefined, { origin: "https://evil.example" });
    expect(bad.headers!["access-control-allow-origin"]).toBeUndefined();
  });
  it("routes protégées : 401 sans session, 403 avec le mauvais rôle", async () => {
    const c = client();
    expect((await c.call("GET", "/api/v1/orders")).status).toBe(401);
    expect((await c.call("GET", "/api/v1/seller/orders")).status).toBe(401);
    const buyer = await c.as("acheteur@nakul.test");
    expect((await buyer.call("GET", "/api/v1/seller/orders")).status).toBe(403);
    expect((await buyer.call("GET", "/api/v1/admin/stores")).status).toBe(403);
    expect((await buyer.call("GET", "/ops/queue")).status).toBe(401);
  });
  it("tunnel complet : commande → paiement test → vendeur voit la commande → autre vendeur non", async () => {
    const c = client();
    const buyer = await c.as("acheteur@nakul.test");
    const list = await buyer.call("GET", "/api/v1/products?search=Canap");
    const prod = list.body.items[0];
    // prix falsifié côté client : ignoré
    const quote = await buyer.call("POST", "/api/v1/cart/quote", { items: [{ productId: prod.id, quantity: 1, priceMinor: 1 }] });
    expect(quote.body.totalMinor).toBe(prod.priceMinor + 2000);
    const order = await buyer.call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: addr }, { "idempotency-key": "e2e-key-123456" });
    expect(order.status).toBe(201);
    expect(order.body.paymentStatus).toBe("PENDING");
    const again = await buyer.call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: addr }, { "idempotency-key": "e2e-key-123456" });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(order.body.id);

    const v1 = await c.as("vendeur1@nakul.test");
    expect((await v1.call("GET", "/api/v1/seller/orders")).body).toHaveLength(0); // pas encore payée

    const sim = await buyer.call("POST", `/dev/payments/${order.body.id}/simulate`, { outcome: "success" });
    expect(sim.status).toBe(200);
    expect(sim.body.webhook).toBe("APPLIED");
    expect((await buyer.call("GET", `/api/v1/orders/${order.body.id}`)).body.parcels[0].state).toBe("PAID");

    const orders = (await v1.call("GET", "/api/v1/seller/orders")).body;
    expect(orders).toHaveLength(1);
    const parcel = orders[0].id;
    const v2 = await c.as("vendeur2@nakul.test");
    expect((await v2.call("GET", "/api/v1/seller/orders")).body).toHaveLength(0);
    expect((await v2.call("POST", `/api/v1/seller/orders/${parcel}/accept`)).status).toBe(404);
    expect((await v1.call("POST", `/api/v1/seller/orders/${parcel}/accept`)).status).toBe(200);

    const stranger = await c.as("admin@nakul.test");
    expect((await stranger.call("GET", `/api/v1/orders/${order.body.id}`)).status).toBe(404);
  });
  it("une simulation en double ne double rien (dédoublonnage du webhook)", async () => {
    const c = client();
    const buyer = await c.as("acheteur@nakul.test");
    const prod = (await buyer.call("GET", "/api/v1/products?search=Chaise")).body.items[0];
    const o = (await buyer.call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: addr }, { "idempotency-key": "dup-key-123456" })).body;
    expect((await buyer.call("POST", `/dev/payments/${o.id}/simulate`, {})).body.webhook).toBe("APPLIED");
    expect((await buyer.call("POST", `/dev/payments/${o.id}/simulate`, {})).body.webhook).toBe("DUPLICATE");
  });
  it("refus vendeur : un cas de remboursement apparaît dans le Centre d'opérations (console admin par cookie)", async () => {
    const c = client();
    const buyer = await c.as("acheteur@nakul.test");
    const prod = (await buyer.call("GET", "/api/v1/products?search=Canap")).body.items[0];
    const o = (await buyer.call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: addr }, { "idempotency-key": "ref-key-123456" })).body;
    await buyer.call("POST", `/dev/payments/${o.id}/simulate`, {});
    const v1 = await c.as("vendeur1@nakul.test");
    const parcel = (await v1.call("GET", "/api/v1/seller/orders")).body[0].id;
    expect((await v1.call("POST", `/api/v1/seller/orders/${parcel}/reject`, {})).status).toBe(400);
    expect((await v1.call("POST", `/api/v1/seller/orders/${parcel}/reject`, { reason: "Rupture" })).status).toBe(200);
    const admin = await c.as("admin@nakul.test");
    const q = await admin.call("GET", "/ops/queue");
    expect(q.status).toBe(200);
    expect(JSON.stringify(q.body)).toContain("REFUND_DUE");
  });
  it("hors mode test, /dev/* n'existe pas", async () => {
    const c = client(false);
    expect((await c.call("POST", "/dev/payments/x/simulate", {})).status).toBe(404);
    const cfg = await c.call("GET", "/api/v1/config");
    expect(cfg.body).toMatchObject({ testMode: false, paymentMethods: [], paymentsAvailable: false, currency: "XOF", coverage: { launch: { id: "SN-DK", kind: "REGION" } } });
  });
  it("DEV_MODE refusé en production", () => {
    expect(() => loadConfig({ ...env, DEV_MODE: "1", NODE_ENV: "production" })).toThrow(/DEV_MODE/);
  });
});
