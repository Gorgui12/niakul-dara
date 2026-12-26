import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./main.js";
import { loadConfig } from "./config.js";
import type { RequestInfo } from "./app.js";

const env = {
  TOKEN_SECRET: "t".repeat(40),
  PSP_WEBHOOK_SECRET: "p".repeat(20),
  CARRIER_WEBHOOK_SECRET: "c".repeat(20),
  DEV_MODE: "1",
  CLOUDINARY_CLOUD_NAME: "nakul-demo",
  CLOUDINARY_API_KEY: "1234",
  CLOUDINARY_API_SECRET: "secret",
};
const ORIGIN = "http://localhost:5173";
const png = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0, 0, 0, 0, 0,
]);
const dataUrl = `data:image/png;base64,${png.toString("base64")}`;

function client() {
  const built = buildApp(loadConfig(env));
  let cookie: string | undefined;
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}, c = cookie) => {
    const [p, qs] = path.split("?");
    const req: RequestInfo = {
      ip: "1.1.1.1", method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
      headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}), ...extra }, rawBody: body === undefined ? "" : JSON.stringify(body),
    };
    const r = await built.app.handle(req);
    const set = r.headers?.["set-cookie"];
    if (set) cookie = set.startsWith("nd_session=;") ? undefined : set.split(";")[0]!;
    return r as { status: number; body: any; headers?: Record<string, string> };
  };
  const as = async (email: string) => {
    let c = cookie;
    cookie = undefined;
    await call("POST", "/api/v1/auth/login", { email, password: "dev-password-123" });
    const token = cookie;
    cookie = c;
    return (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => call(method, path, body, extra, token);
  };
  return { call, as };
}

function cloudinaryMock() {
  const calls: Array<{ url: string; form: FormData }> = [];
  let n = 0;
  const fetchMock = vi.fn(async (url: string, init: { method: string; body: FormData }) => {
    calls.push({ url, form: init.body });
    if (url.endsWith("/image/upload")) {
      const folder = String(init.body.get("folder"));
      const publicId = String(init.body.get("public_id"));
      const secureUrl = `https://res.cloudinary.com/nakul-demo/image/upload/v1/${folder}/${publicId}_${++n}.png`;
      return new Response(JSON.stringify({ secure_url: secureUrl }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("API images produit", () => {
  it("vérifie la propriété et la limite de 8 images avant tout appel Cloudinary", async () => {
    const calls = cloudinaryMock();
    const c = client();
    const seller1 = await c.as("vendeur1@nakul.test");
    const seller2 = await c.as("vendeur2@nakul.test");
    const own = (await seller1("GET", "/api/v1/seller/products")).body[0].id;
    const foreign = (await seller2("GET", "/api/v1/seller/products")).body[0].id;

    expect((await seller1("POST", `/api/v1/seller/products/${foreign}/images`, { dataUrl }, { origin: ORIGIN })).status).toBe(404);
    expect(calls).toHaveLength(0);

    const eight = Array.from({ length: 8 }, (_, i) => ({ url: `https://res.cloudinary.com/nakul-demo/image/upload/nakul/products/p1/img${i}.png`, alt: "" }));
    expect((await seller1("PATCH", `/api/v1/seller/products/${own}/images`, { images: eight }, { origin: ORIGIN })).status).toBe(200);
    expect((await seller1("POST", `/api/v1/seller/products/${own}/images`, { dataUrl }, { origin: ORIGIN })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("téléverse avec alt, publie l'image et détruit le fichier distant quand l'image est retirée", async () => {
    const calls = cloudinaryMock();
    const c = client();
    const seller = await c.as("vendeur1@nakul.test");
    const id = (await seller("GET", "/api/v1/seller/products")).body[0].id;

    const up = await seller("POST", `/api/v1/seller/products/${id}/images`, { dataUrl, alt: "Canapé 3 places tissu" }, { origin: ORIGIN });
    expect(up.status).toBe(200);
    expect(up.body.images[0].alt).toBe("Canapé 3 places tissu");
    const url = up.body.images[0].url as string;
    expect(url).toMatch(/^https:\/\/res\.cloudinary\.com\/nakul-demo\/image\/upload\//);
    expect((await c.call("GET", `/api/v1/products/${id}`)).body.images[0].url).toBe(url);
    expect(calls.some((x) => x.url.endsWith("/image/upload"))).toBe(true);

    const del = await seller("DELETE", `/api/v1/seller/products/${id}/images`, { url }, { origin: ORIGIN });
    expect(del.status).toBe(200);
    expect(del.body.images).toHaveLength(0);
    await vi.waitFor(() => expect(calls.some((x) => x.url.endsWith("/image/destroy"))).toBe(true));
    const destroy = calls.find((x) => x.url.endsWith("/image/destroy"))!;
    expect(String(destroy.form.get("public_id"))).toMatch(/^nakul\/products\/[^/]+\//);
    expect(String(destroy.form.get("signature"))).toMatch(/^[0-9a-f]{40}$/);
  });

  it("détruit aussi les images retirées par PATCH /images", async () => {
    const calls = cloudinaryMock();
    const c = client();
    const seller = await c.as("vendeur1@nakul.test");
    const id = (await seller("GET", "/api/v1/seller/products")).body[0].id;
    const old = "https://res.cloudinary.com/nakul-demo/image/upload/nakul/products/p1/old.png";
    const kept = "https://res.cloudinary.com/nakul-demo/image/upload/nakul/products/p1/kept.png";
    expect((await seller("PATCH", `/api/v1/seller/products/${id}/images`, { images: [{ url: old, alt: "" }, { url: kept, alt: "" }] }, { origin: ORIGIN })).status).toBe(200);

    expect((await seller("PATCH", `/api/v1/seller/products/${id}/images`, { images: [{ url: kept, alt: "Conservée" }] }, { origin: ORIGIN })).status).toBe(200);
    await vi.waitFor(() => expect(calls.some((x) => x.url.endsWith("/image/destroy"))).toBe(true));
    expect(calls.filter((x) => x.url.endsWith("/image/destroy"))).toHaveLength(1);
    expect(String(calls.find((x) => x.url.endsWith("/image/destroy"))!.form.get("public_id"))).toBe("nakul/products/p1/old");
  });

  it("rejette une URL d'un autre cloud et limite le nombre de téléversements", async () => {
    const calls = cloudinaryMock();
    const c = client();
    const seller = await c.as("vendeur1@nakul.test");
    const id = (await seller("GET", "/api/v1/seller/products")).body[0].id;

    const bad = await seller("PATCH", `/api/v1/seller/products/${id}/images`, { images: [{ url: "https://res.cloudinary.com/autre/image/upload/abc.jpg", alt: "" }] }, { origin: ORIGIN });
    expect(bad.status).toBe(400);

    let last = 0;
    for (let i = 0; i < 21; i++) {
      const r = await seller("POST", `/api/v1/seller/products/${id}/images`, { dataUrl }, { origin: ORIGIN });
      last = r.status;
      if (r.status === 200) await seller("DELETE", `/api/v1/seller/products/${id}/images`, { url: r.body.images[0].url }, { origin: ORIGIN });
    }
    expect(last).toBe(429);
    expect(calls.filter((x) => x.url.endsWith("/image/upload"))).toHaveLength(20);
  });
});
