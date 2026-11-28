import { describe, expect, it } from "vitest";
import { buildApp } from "./main.js";
import { loadConfig } from "./config.js";
import type { RequestInfo } from "./app.js";

const env = { TOKEN_SECRET: "t".repeat(40), PSP_WEBHOOK_SECRET: "p".repeat(20), CARRIER_WEBHOOK_SECRET: "c".repeat(20) };
const ADDR = { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" };

function harness() {
  const built = buildApp(loadConfig({ ...env, DEV_MODE: "1" }));
  const make = () => {
    let cookie: string | undefined;
    return {
      async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
        const [p, qs] = path.split("?");
        const r = await built.app.handle({
          ip: "1.1.1.1", method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
          headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra },
          rawBody: body === undefined ? "" : JSON.stringify(body),
        } as RequestInfo);
        const set = r.headers?.["set-cookie"];
        if (set) cookie = set.startsWith("nd_session=;") ? undefined : set.split(";")[0]!;
        return r as { status: number; body: any; headers?: Record<string, string> };
      },
      async as(email: string) {
        const who = make();
        const r = await who.call("POST", "/api/v1/auth/login", { email, password: "dev-password-123" });
        if (r.status !== 200) throw new Error(`login ${email}: ${r.status}`);
        return who;
      },
    };
  };
  return { built, client: make() };
}

/** Ouvre une commande pour l'acheteur d'essai et renvoie son identifiant. */
async function newOrder(buyer: ReturnType<typeof harness>["client"]): Promise<string> {
  const list = await buyer.call("GET", "/api/v1/products?search=Canap%C3%A9");
  const product = list.body.items[0];
  const o = await buyer.call("POST", "/api/v1/orders", { items: [{ productId: product.id, quantity: 1 }], address: ADDR, idempotencyKey: `sup-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}` });
  if (o.status !== 201 && o.status !== 200) throw new Error(`order: ${o.status} ${JSON.stringify(o.body)}`);
  return o.body.id;
}

async function openTicket(buyer: ReturnType<typeof harness>["client"], input: Record<string, unknown> = {}) {
  const orderId = await newOrder(buyer);
  const r = await buyer.call("POST", "/api/v1/support/tickets", { categoryId: "ITEM_DAMAGED", subject: "Article cassé", description: "L'article est arrivé cassé.", orderId, ...input });
  if (r.status !== 201) throw new Error(`ticket: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.ticket.id as string;
}

describe("API centre de support", () => {
  it("centre d'aide public sans connexion", async () => {
    const { client } = harness();
    const home = await client.call("GET", "/api/v1/help");
    expect(home.status).toBe(200);
    expect(home.body.groups.length).toBeGreaterThan(0);
    expect((await client.call("GET", "/api/v1/help/articles")).body.length).toBeGreaterThan(0);
    expect((await client.call("GET", "/api/v1/help/articles/suivre-une-commande")).status).toBe(200);
    expect((await client.call("GET", "/api/v1/help/articles/inconnu")).status).toBe(404);
  });

  it("ouverture de dossier : anonyme refusé, client accepté, vendeur interdit", async () => {
    const { client } = harness();
    expect((await client.call("POST", "/api/v1/support/tickets", { categoryId: "ORDER_CANCELLED", subject: "x", description: "yyyyyyyy" })).status).toBe(401);
    const buyer = await client.as("acheteur@nakul.test");
    const id = await openTicket(buyer);
    const mine = await buyer.call("GET", "/api/v1/support/tickets");
    expect(mine.body.some((t: { id: string }) => t.id === id)).toBe(true);
    const detail = await buyer.call("GET", `/api/v1/support/tickets/${id}`);
    expect(detail.body.ticket.storeName).toBeTruthy();
    expect(detail.body.ticket.order.parcels.length).toBeGreaterThan(0);
    const seller = await client.as("vendeur1@nakul.test");
    expect((await seller.call("POST", "/api/v1/support/tickets", { categoryId: "ORDER_CANCELLED", subject: "x", description: "yyyyyyyy" })).status).toBe(403);
  });

  it("le vendeur voit les dossiers de sa boutique, pas les autres", async () => {
    const { client } = harness();
    const buyer = await client.as("acheteur@nakul.test");
    const id = await openTicket(buyer);
    const v1 = await client.as("vendeur1@nakul.test");
    const list = await v1.call("GET", "/api/v1/seller/support");
    expect(list.status).toBe(200);
    expect(list.body.some((t: { id: string }) => t.id === id)).toBe(true);
    const v2 = await client.as("vendeur2@nakul.test");
    const other = await v2.call("GET", "/api/v1/seller/support");
    expect(other.body.some((t: { id: string }) => t.id === id)).toBe(false);
  });

  it("permissions du personnel : lecture, traitement, articles", async () => {
    const { client } = harness();
    const buyer = await client.as("acheteur@nakul.test");
    const id = await openTicket(buyer);

    const mod = await client.as("moderateur@nakul.test");
    expect((await mod.call("GET", "/api/v1/admin/support/queue")).status).toBe(403);
    expect((await mod.call("GET", "/api/v1/admin/support/articles")).status).toBe(403);

    const audit = await client.as("auditeur@nakul.test");
    expect((await audit.call("GET", "/api/v1/admin/support/queue")).status).toBe(200);
    expect((await audit.call("POST", `/api/v1/admin/support/tickets/${id}/assign`, {})).status).toBe(403);

    const support = await client.as("support@nakul.test");
    expect((await support.call("POST", `/api/v1/admin/support/tickets/${id}/assign`, {})).status).toBe(200);
    const wait = await support.call("POST", `/api/v1/admin/support/tickets/${id}/actions`, { action: "REQUEST_CUSTOMER", message: "Pouvez-vous préciser ?" });
    expect(wait.status).toBe(200);
    expect(wait.body.ticket.status).toBe("WAITING_CUSTOMER");
    // Le client répond : le dossier quitte l'attente.
    const reply = await buyer.call("POST", `/api/v1/support/tickets/${id}/messages`, { body: "Voici des précisions." });
    expect(reply.status).toBe(200);
    expect(reply.body.ticket.status).toBe("ASSIGNED");
  });

  it("dossier sensible : accès restreint au personnel habilité aux données client", async () => {
    const { client } = harness();
    const buyer = await client.as("acheteur@nakul.test");
    const r = await buyer.call("POST", "/api/v1/support/tickets", { categoryId: "ACCOUNT_COMPROMISED", subject: "Accès suspect", description: "Connexion inconnue constatée." });
    expect(r.status).toBe(201);
    const id = r.body.ticket.id;
    const support = await client.as("support@nakul.test");
    expect((await support.call("GET", `/api/v1/admin/support/tickets/${id}`)).status).toBe(200);
    const audit = await client.as("auditeur@nakul.test");
    expect((await audit.call("GET", `/api/v1/admin/support/tickets/${id}`)).status).toBe(404);
  });

  it("décision financière : réservée au rôle financier, exécution séparée", async () => {
    const { client } = harness();
    const buyer = await client.as("acheteur@nakul.test");
    const id = await openTicket(buyer);
    const support = await client.as("support@nakul.test");
    // Support ne peut pas décider d'un remboursement.
    expect((await support.call("POST", `/api/v1/admin/support/tickets/${id}/decisions`, { type: "REFUND_PARTIAL", rationale: "Demande de remboursement partiel.", refundMinor: 5000 })).status).toBe(403);
    const finance = await client.as("finance@nakul.test");
    const d = await finance.call("POST", `/api/v1/admin/support/tickets/${id}/decisions`, { type: "REFUND_PARTIAL", rationale: "Article endommagé constaté.", refundMinor: 20000 });
    expect(d.status).toBe(200);
    const decision = d.body.ticket.decisions[0];
    expect(decision.execution.status).toBe("PENDING");
    expect(decision.execution.reference).toBeNull();
    const exec = await finance.call("POST", `/api/v1/admin/support/tickets/${id}/decisions/${decision.id}/execute`, { reference: "REF-2026-9" });
    expect(exec.status).toBe(200);
    expect(exec.body.ticket.decisions[0].execution.status).toBe("EXECUTED");
  });

  it("pièce jointe transmise en base64 et servie après contrôle d'accès", async () => {
    const { client } = harness();
    const buyer = await client.as("acheteur@nakul.test");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
    const orderId = await newOrder(buyer);
    const r = await buyer.call("POST", "/api/v1/support/tickets", { categoryId: "ITEM_DAMAGED", subject: "Photo du colis", description: "Voir la photo jointe pour constater.", orderId, attachments: [{ filename: "colis.png", mime: "image/png", dataBase64: png }] });
    expect(r.status).toBe(201);
    const att = r.body.ticket.attachments[0];
    expect(att.mime).toBe("image/png");
    const got = await buyer.call("GET", `/api/v1/support/tickets/${r.body.ticket.id}/attachments/${att.id}`);
    expect(got.status).toBe(200);
    expect(got.body.attachment.dataBase64).toBe(png);
  });

  it("articles d'aide : gestion réservée à la permission dédiée", async () => {
    const { client } = harness();
    const finance = await client.as("finance@nakul.test");
    expect((await finance.call("POST", "/api/v1/admin/support/articles", { title: "Test", summary: "Résumé", body: "Contenu suffisamment long pour être accepté.", group: "ORDER" })).status).toBe(403);
    const support = await client.as("support@nakul.test");
    const created = await support.call("POST", "/api/v1/admin/support/articles", { slug: "guide-test", title: "Guide de test", summary: "Un résumé", body: "Un contenu de test suffisamment long.", group: "PLATFORM" });
    expect(created.status).toBe(201);
    expect((await client.call("GET", "/api/v1/help/articles/guide-test")).status).toBe(200);
    expect((await support.call("POST", `/api/v1/admin/support/articles/${created.body.id}/publish`, { published: false })).status).toBe(200);
    expect((await client.call("GET", "/api/v1/help/articles/guide-test")).status).toBe(404);
  });

  it("statistiques : chiffres réels, jamais inventés", async () => {
    const { client } = harness();
    const support = await client.as("support@nakul.test");
    const before = await support.call("GET", "/api/v1/admin/support/stats");
    expect(before.body.medianFirstResponseMs).toBeNull();
    const buyer = await client.as("acheteur@nakul.test");
    await openTicket(buyer);
    const after = await support.call("GET", "/api/v1/admin/support/stats");
    expect(after.body.open).toBe(1);
    expect(after.body.byGroup.ORDER).toBe(1);
  });
});
