import { describe, expect, it, vi } from "vitest";
import { ApiError, createClient } from "./client.js";

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("api-client", () => {
  it("envoie les cookies, la clé d'idempotence et parse le JSON", async () => {
    const f = vi.fn(async () => res(200, { id: "o1" }));
    const c = createClient({ fetch: f as never });
    await c.checkout({ items: [], address: { fullName: "a", phone: "1", city: "d", line: "l" } }, "key-123456789");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/orders");
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("key-123456789");
  });
  it("normalise les erreurs serveur en ApiError", async () => {
    const c = createClient({ fetch: (async () => res(409, { error: { code: "OUT_OF_STOCK", message: "Rupture" } })) as never });
    await expect(c.quote([])).rejects.toMatchObject({ status: 409, code: "OUT_OF_STOCK", message: "Rupture" });
  });
  it("erreur réseau explicite, erreur non JSON gérée", async () => {
    await expect(createClient({ fetch: (async () => { throw new Error("x"); }) as never }).config()).rejects.toMatchObject({ code: "NETWORK" });
    const c = createClient({ fetch: (async () => new Response("<html>", { status: 502 })) as never });
    await expect(c.config()).rejects.toBeInstanceOf(ApiError);
  });
  it("construit la query string sans valeurs vides", async () => {
    const f = vi.fn(async () => res(200, { total: 0, items: [] }));
    await createClient({ fetch: f as never }).products({ search: "lit", category: "", limit: 5 });
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/v1/products?search=lit&limit=5");
  });
  it("centre d'aide et espace client : chemins et filtres corrects", async () => {
    const f = vi.fn(async () => res(200, {}));
    const c = createClient({ fetch: f as never });
    await c.help.article("suivre-une-commande");
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/v1/help/articles/suivre-une-commande");
    await c.support.tickets({ open: true, limit: 20 });
    expect((f.mock.calls[1] as unknown as [string])[0]).toBe("/api/v1/support/tickets?open=1&limit=20");
    await c.support.create({ categoryId: "ITEM_DAMAGED", subject: "Cassé", description: "Article cassé à réception." });
    const [url, init] = f.mock.calls[2] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/support/tickets");
    expect(JSON.parse(init.body as string)).toMatchObject({ categoryId: "ITEM_DAMAGED" });
  });
  it("console support : file, médiation et articles", async () => {
    const f = vi.fn(async () => res(200, {}));
    const c = createClient({ fetch: f as never });
    await c.admin.support.queue({ priority: "URGENT" });
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/v1/admin/support/queue?priority=URGENT");
    await c.admin.support.executeDecision("t1", "d1", "REF-1");
    expect((f.mock.calls[1] as unknown as [string])[0]).toBe("/api/v1/admin/support/tickets/t1/decisions/d1/execute");
    await c.admin.support.setArticlePublished("a1", false);
    const [url, init] = f.mock.calls[2] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/admin/support/articles/a1/publish");
    expect(JSON.parse(init.body as string)).toEqual({ published: false });
  });
});
