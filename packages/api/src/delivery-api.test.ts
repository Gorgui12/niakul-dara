import { describe, expect, it } from "vitest";
import { buildApp } from "./main.js";
import { loadConfig } from "./config.js";
import type { RequestInfo } from "./app.js";

const env = { TOKEN_SECRET: "t".repeat(40), PSP_WEBHOOK_SECRET: "p".repeat(20), CARRIER_WEBHOOK_SECRET: "c".repeat(20) };
const ORIGIN = "http://localhost:5173";
const PASSWORD = "dev-password-123";

type Built = ReturnType<typeof buildApp>;
type Session = { call(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<{ status: number; body: any; headers?: Record<string, string> }> };

function session(built: Built, ip: string): Session {
  let cookie: string | undefined;
  return {
    async call(method, path, body, extra = {}) {
      const [p, qs] = path.split("?");
      const req: RequestInfo = {
        ip, method, path: p!, query: Object.fromEntries(new URLSearchParams(qs ?? "")),
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra }, rawBody: body === undefined ? "" : JSON.stringify(body),
      };
      const r = await built.app.handle(req);
      const set = r.headers?.["set-cookie"];
      if (set) cookie = set.startsWith("nd_session=;") ? undefined : set.split(";")[0]!;
      return r as { status: number; body: any; headers?: Record<string, string> };
    },
  };
}

function client() {
  const built = buildApp(loadConfig({ ...env, DEV_MODE: "1" }));
  return {
    ...built,
    ...session(built, "1.1.1.1"),
    async as(email: string): Promise<Session> {
      const who = session(built, "2.2.2.2");
      const r = await who.call("POST", "/api/v1/auth/login", { email, password: PASSWORD });
      if (r.status !== 200) throw new Error(`login ${email} → ${r.status}`);
      return who;
    },
  };
}

const loc = (label: string) => ({ label, city: "Dakar", line: "Rue 10", contactName: "Contact", phone: "770000000", instructions: "" });
const verifiedDriver = (drivers: any[]) => drivers.find((d) => d.verification === "VERIFIED")!;

describe("API logistique — console admin et application livreur", () => {
  it("parcours complet : colis → mission → affectation → remise avec code, et séparation des pouvoirs", async () => {
    const c = client();
    expect((await c.call("GET", "/api/v1/admin/logistics/overview")).status).toBe(401);
    expect((await c.call("GET", "/api/v1/driver/me")).status).toBe(401);

    const logi = await c.as("logistique@nakul.test");
    expect((await logi.call("GET", "/api/v1/admin/logistics/overview")).status).toBe(200);

    // Un auditeur LIT, mais ne dispatche pas.
    const auditeur = await c.as("auditeur@nakul.test");
    expect((await auditeur.call("GET", "/api/v1/admin/logistics/overview")).status).toBe(200);
    expect((await auditeur.call("POST", "/api/v1/admin/logistics/drivers", { name: "X", phone: "1" })).status).toBe(403);
    // Un agent de support n'a AUCUN accès logistique.
    const support = await c.as("support@nakul.test");
    expect((await support.call("GET", "/api/v1/admin/logistics/overview")).status).toBe(403);

    // Pas de collision de routes : `GET /admin/logistics` (sans segment) reste la vue logistique du noyau
    // marketplace, et n'est PAS interceptée par la console du dernier kilomètre.
    const market = await logi.call("GET", "/api/v1/admin/logistics");
    expect(market.status).toBe(200);
    expect(market.body).toHaveProperty("counts");

    // Création en une étape : compte DRIVER + fiche vérifiée et reliée automatiquement.
    const created = await logi.call("POST", "/api/v1/admin/logistics/drivers", {
      name: "Moussa Diop", phone: "770000002", email: "moussa@nakul.test", password: PASSWORD,
    });
    expect(created.status).toBe(201);
    expect(created.body.verification).toBe("VERIFIED");
    expect(created.body.accountId).toBeTruthy();
    const moussa = await c.as("moussa@nakul.test");
    expect((await moussa.call("GET", "/api/v1/driver/me")).status).toBe(200);

    const parcel = await logi.call("POST", "/api/v1/admin/logistics/parcels", {
      orderId: "o1", sellerOrderId: "so1", storeId: "s1", storeName: "Boutique Démo", pickup: loc("Dépôt"), destination: loc("Client"),
    });
    expect(parcel.status).toBe(201);
    expect(parcel.body.reference).toMatch(/^ND-\d{5}$/);

    const mission = await logi.call("POST", "/api/v1/admin/logistics/missions", {
      type: "DELIVERY", parcelIds: [parcel.body.id], pickup: loc("Dépôt"), destination: loc("Client"),
    });
    expect(mission.status).toBe(201);
    const missionId: string = mission.body.mission.id;
    const code: string = mission.body.deliveryCode;
    expect(code).toMatch(/^\d{6}$/);

    // Le livreur d'essai (vérifié) prend la mission.
    const seeded = verifiedDriver((await logi.call("GET", "/api/v1/admin/logistics/drivers")).body);
    expect((await logi.call("POST", `/api/v1/admin/logistics/missions/${missionId}/assign`, { driverId: seeded.id })).status).toBe(200);
    expect((await logi.call("POST", `/api/v1/admin/logistics/missions/${missionId}/assign`, { driverId: seeded.id })).status).toBe(200); // idempotent

    // Un compte sans livreur ne peut pas agir.
    const buyer = await c.as("acheteur@nakul.test");
    expect((await buyer.call("GET", "/api/v1/driver/me")).status).toBe(403);

    const livreur = await c.as("livreur@nakul.test");
    expect((await livreur.call("GET", "/api/v1/driver/me")).status).toBe(200);
    expect((await livreur.call("GET", "/api/v1/driver/missions")).body.map((m: { id: string }) => m.id)).toContain(missionId);

    expect((await livreur.call("POST", `/api/v1/driver/missions/${missionId}/accept`, {})).status).toBe(200);
    expect((await livreur.call("POST", `/api/v1/driver/missions/${missionId}/arrive`, {})).status).toBe(200);
    expect((await livreur.call("POST", `/api/v1/driver/missions/${missionId}/pickup`, { scannedParcelIds: [parcel.body.id] })).status).toBe(200);
    expect((await livreur.call("POST", `/api/v1/driver/missions/${missionId}/depart`, {})).status).toBe(200);

    const wrong = await livreur.call("POST", `/api/v1/driver/missions/${missionId}/complete`, { code: "000000" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe("DELIVERY_CODE_INVALID");

    const done = await livreur.call("POST", `/api/v1/driver/missions/${missionId}/complete`, { code });
    expect(done.status).toBe(200);
    expect(done.body.state).toBe("COMPLETED");
    expect((await logi.call("GET", `/api/v1/admin/logistics/parcels/${parcel.body.id}`)).body.state).toBe("DELIVERED");
  });

  it("un livreur ne peut agir que sur SES missions (isolation)", async () => {
    const c = client();
    const logi = await c.as("logistique@nakul.test");
    const parcel = (await logi.call("POST", "/api/v1/admin/logistics/parcels", { orderId: "o2", sellerOrderId: "so2", storeId: "s", storeName: "B", pickup: loc("D"), destination: loc("C") })).body;
    const missionId = (await logi.call("POST", "/api/v1/admin/logistics/missions", { type: "DELIVERY", parcelIds: [parcel.id], pickup: loc("D"), destination: loc("C") })).body.mission.id;
    // Aucun livreur affecté : accept refusé.
    const livreur = await c.as("livreur@nakul.test");
    expect((await livreur.call("POST", `/api/v1/driver/missions/${missionId}/accept`, {})).status).toBe(403);
  });

  it("crée un compte DRIVER dédié, refuse un compte acheteur, et permet réaffectation/déliaison par e-mail", async () => {
    const c = client();
    const logi = await c.as("logistique@nakul.test");
    const invalid = await logi.call("POST", "/api/v1/admin/logistics/drivers", { name: "Awa", phone: "770000003", email: "awa@nakul.test", password: "court" });
    expect(invalid.status).toBe(400);
    const created = await logi.call("POST", "/api/v1/admin/logistics/drivers", { name: "Awa Diop", phone: "770000003", email: "awa@nakul.test", password: PASSWORD });
    expect(created.status).toBe(201);
    expect((await logi.call("POST", "/api/v1/admin/logistics/drivers", { name: "Doublon", phone: "770000004", email: "AWA@nakul.test", password: PASSWORD })).status).toBe(409);

    const login = await c.call("POST", "/api/v1/auth/login", { email: "awa@nakul.test", password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe("DRIVER");
    expect(login.body.user.permissions).toContain("driver.access");
    const connect = session(c, "3.3.3.3");
    await connect.call("POST", "/api/v1/auth/login", { email: "awa@nakul.test", password: PASSWORD });
    expect((await connect.call("GET", "/api/v1/driver/me")).status).toBe(200);

    // Un compte BUYER ne peut jamais être relié à une fiche livreur.
    const buyerLink = await logi.call("POST", `/api/v1/admin/logistics/drivers/${created.body.id}/account`, { accountEmail: "acheteur@nakul.test" });
    expect(buyerLink.status).toBe(400);
    expect(buyerLink.body.error.message).toMatch(/compte livreur/i);

    // Réaffectation à une autre fiche : l'ancienne perd son compte, la nouvelle le récupère.
    const other = await logi.call("POST", "/api/v1/admin/logistics/drivers", { name: "Binta", phone: "770000005", email: "binta@nakul.test", password: PASSWORD });
    expect(other.status).toBe(201);
    const moved = await logi.call("POST", `/api/v1/admin/logistics/drivers/${other.body.id}/account`, { accountEmail: "awa@nakul.test" });
    expect(moved.status).toBe(200);
    expect((await connect.call("GET", "/api/v1/driver/me")).body.driver.id).toBe(other.body.id);

    // Déliaison : le compte DRIVER conserve son rôle mais perd l'accès à l'espace livreur.
    expect((await logi.call("POST", `/api/v1/admin/logistics/drivers/${other.body.id}/account`, null)).status).toBe(200);
    expect((await connect.call("GET", "/api/v1/driver/me")).status).toBe(403);
    // Un refus de vérification délie aussi le compte.
    expect((await logi.call("POST", `/api/v1/admin/logistics/drivers/${created.body.id}/decision`, { decision: "REJECTED" })).status).toBe(200);
    expect((await c.call("POST", "/api/v1/auth/login", { email: "awa@nakul.test", password: PASSWORD })).body.user.role).toBe("DRIVER");
  });
});

describe("API logistique — pont vers les commandes vendeur", () => {
  it("la remise du colis fait passer la commande vendeur à DELIVERED (machine d'états du domaine)", async () => {
    const c = client();
    const addr = { fullName: "A B", phone: "770000000", city: "Dakar", line: "Rue 1" };
    const buyer = await c.as("acheteur@nakul.test");
    const prod = (await buyer.call("GET", "/api/v1/products?search=Canap")).body.items[0];
    const order = (await buyer.call("POST", "/api/v1/orders", { items: [{ productId: prod.id, quantity: 1 }], address: addr }, { "idempotency-key": "logi-bridge-1" })).body;
    expect((await buyer.call("POST", `/dev/payments/${order.id}/simulate`, {})).body.webhook).toBe("APPLIED");

    // Le vendeur prépare le colis jusqu'à READY_FOR_PICKUP (état requis par la collecte).
    const v1 = await c.as("vendeur1@nakul.test");
    const so = (await v1.call("GET", "/api/v1/seller/orders")).body[0];
    expect(so.state).toBe("PAID");
    for (const action of ["accept", "prepare", "ready"]) {
      expect((await v1.call("POST", `/api/v1/seller/orders/${so.id}/${action}`, {})).status).toBe(200);
    }

    // Le passage à « Prête à être collectée » enregistre automatiquement le colis logistique : il est visible
    // dans la console logistique sans enregistrement manuel.
    const logi = await c.as("logistique@nakul.test");
    const parcels = (await logi.call("GET", "/api/v1/admin/logistics/parcels")).body;
    const parcel = parcels.find((p: { sellerOrderId: string }) => p.sellerOrderId === so.id);
    expect(parcel).toBeTruthy();
    expect(parcel.state).toBe("READY_FOR_PICKUP");
    expect(parcel.missionId).toBeNull();
    const destination = { label: "Client", city: so.ship.city, line: so.ship.line, contactName: so.ship.fullName, phone: so.ship.phone, instructions: "" };
    const created = (await logi.call("POST", "/api/v1/admin/logistics/missions", { type: "DELIVERY", parcelIds: [parcel.id], pickup: loc("Atelier"), destination })).body;
    const missionId: string = created.mission.id;
    const seeded = verifiedDriver((await logi.call("GET", "/api/v1/admin/logistics/drivers")).body);
    await logi.call("POST", `/api/v1/admin/logistics/missions/${missionId}/assign`, { driverId: seeded.id });

    // L'affectation fait déjà avancer la commande (le vendeur a marqué prêt).
    expect((await v1.call("GET", "/api/v1/seller/orders")).body[0].state).toBe("PICKUP_ASSIGNED");

    const livreur = await c.as("livreur@nakul.test");
    for (const step of ["accept", "arrive"]) await livreur.call("POST", `/api/v1/driver/missions/${missionId}/${step}`, {});
    await livreur.call("POST", `/api/v1/driver/missions/${missionId}/pickup`, { scannedParcelIds: [parcel.id] });
    expect((await v1.call("GET", "/api/v1/seller/orders")).body[0].state).toBe("PICKED_UP");

    await livreur.call("POST", `/api/v1/driver/missions/${missionId}/depart`, {});
    expect((await v1.call("GET", "/api/v1/seller/orders")).body[0].state).toBe("OUT_FOR_DELIVERY");

    const done = await livreur.call("POST", `/api/v1/driver/missions/${missionId}/complete`, { code: created.deliveryCode });
    expect(done.status).toBe(200);
    expect((await v1.call("GET", "/api/v1/seller/orders")).body[0].state).toBe("DELIVERED");
  });
});
