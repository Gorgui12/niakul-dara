import { describe, expect, it } from "vitest";
import { buildApp } from "./main.js";
import { loadConfig } from "./config.js";
import type { RequestInfo } from "./app.js";

const env = { TOKEN_SECRET: "t".repeat(40), PSP_WEBHOOK_SECRET: "p".repeat(20), CARRIER_WEBHOOK_SECRET: "c".repeat(20) };
const ORIGIN = "http://localhost:5173";

function client() {
  const built = buildApp(loadConfig({ ...env, DEV_MODE: "1" }));
  const make = (ip: string) => {
    let cookie: string | undefined;
    return {
      async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
        const [p, qs] = path.split("?");
        const req: RequestInfo = {
          ip, method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
          headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), origin: ORIGIN, ...extra },
          rawBody: body === undefined ? "" : JSON.stringify(body),
        };
        const r = await built.app.handle(req);
        const set = r.headers?.["set-cookie"];
        if (set) cookie = set.startsWith("nd_session=;") ? undefined : set.split(";")[0]!;
        return r as { status: number; body: any; headers?: Record<string, string> };
      },
    };
  };
  const as = async (email: string) => { const who = make("2.2.2.2"); await who.call("POST", "/api/v1/auth/login", { email, password: "dev-password-123" }); return who; };
  return { ...built, anon: make("1.1.1.1"), as };
}

describe("API finances (lots de reversement, remboursements, rapprochement)", () => {
  it("authentification et autorisations", async () => {
    const c = client();
    expect((await c.anon.call("GET", "/api/v1/seller/payouts")).status).toBe(401);
    expect((await c.anon.call("GET", "/api/v1/admin/settlements")).status).toBe(401);
    expect((await c.anon.call("GET", "/api/v1/admin/reconciliation")).status).toBe(401);

    const buyer = await c.as("acheteur@nakul.test");
    expect((await buyer.call("GET", "/api/v1/seller/payouts")).status).toBe(403);

    const ops = await c.as("operations@nakul.test");
    expect((await ops.call("GET", "/api/v1/admin/settlements")).status).toBe(403);
    expect((await ops.call("GET", "/api/v1/admin/reconciliation")).status).toBe(403);

    const fin = await c.as("finance@nakul.test");
    expect((await fin.call("GET", "/api/v1/admin/settlements")).status).toBe(200);
    expect((await fin.call("GET", "/api/v1/admin/reconciliation")).status).toBe(200);
  });

  it("le vendeur voit son espace de reversement (vide au départ, aucune erreur)", async () => {
    const c = client();
    const seller = await c.as("vendeur1@nakul.test");
    const r = await seller.call("GET", "/api/v1/seller/payouts");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ currency: "XOF", eligible: [], blocked: [], batches: [] });
    expect(typeof r.body.returnWindowDays).toBe("number");
    expect(r.body.minPayoutMinor).toBe(0);
  });

  it("demande de reversement vide : 400", async () => {
    const c = client();
    const seller = await c.as("vendeur1@nakul.test");
    expect((await seller.call("POST", "/api/v1/seller/payouts", { itemIds: [] })).status).toBe(400);
  });

  it("action sur un lot inconnu : 404 ; permission finance.manage requise", async () => {
    const c = client();
    const ops = await c.as("operations@nakul.test");
    expect((await ops.call("POST", "/api/v1/admin/settlements/sbt_inconnu/cancel", {})).status).toBe(403);
    const fin = await c.as("finance@nakul.test");
    expect((await fin.call("POST", "/api/v1/admin/settlements/sbt_inconnu/cancel", {})).status).toBe(404);
  });

  it("remboursement sur un colis inconnu : 404 (finance)", async () => {
    const c = client();
    const fin = await c.as("finance@nakul.test");
    const r = await fin.call("POST", "/api/v1/admin/seller-orders/so_inconnu/refund", { amountMinor: 1000, reason: "Test" });
    expect(r.status).toBe(404);
  });

  it("rapprochement : relevé vide refusé, ligne fournie classée, résolution tracée", async () => {
    const c = client();
    const fin = await c.as("finance@nakul.test");
    const empty = await fin.call("POST", "/api/v1/admin/reconciliation", { provider: "fake", periodStart: 0, periodEnd: 5_000_000, lines: [] });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe("INVALID_INPUT");

    const run = await fin.call("POST", "/api/v1/admin/reconciliation", {
      provider: "fake", periodStart: 0, periodEnd: 5_000_000,
      lines: [{ providerReference: "PD-ABSENT-1", kind: "CAPTURE", amountMinor: 5000, currency: "XOF", occurredAt: 1 }],
    });
    expect(run.status).toBe(201);
    expect(run.body.summary.discrepancies).toBe(1);
    expect(run.body.items[0].status).toBe("PROVIDER_ONLY");
    expect(run.body.canResolve).toBe(true);

    const resolved = await fin.call("POST", `/api/v1/admin/reconciliation/${run.body.id}/resolve`, {
      providerReference: "PD-ABSENT-1", kind: "CAPTURE", action: "ACCEPT_PROVIDER", note: "Ligne reconnue au relevé bancaire",
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.summary.intact).toBe(true);

    const list = await fin.call("GET", "/api/v1/admin/reconciliation");
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(run.body.id);
  });

  it("verrous d'une commande : permission finance.view et commande existante", async () => {
    const c = client();
    const ops = await c.as("operations@nakul.test");
    expect((await ops.call("GET", "/api/v1/admin/orders/o_inconnu/holds")).status).toBe(403);
    const fin = await c.as("finance@nakul.test");
    expect((await fin.call("GET", "/api/v1/admin/orders/o_inconnu/holds")).status).toBe(404);
  });
});
