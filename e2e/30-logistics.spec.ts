import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type APIRequestContext, type Page, type Playwright } from "@playwright/test";

// Logistique du dernier kilomètre : centre logistique (admin) + application livreur.
// Parcours réels contre l'API de test. Vendeur et acheteur dédiés, créés ici pour ne pas perturber les autres specs.
const ADMIN = "http://localhost:5175";
const DRIVER = "http://localhost:5176";
const API = "http://localhost:3100";
const PW = "dev-password-123";
const { defaultBrowserType: _ignored, ...PIXEL } = devices["Pixel 5"];
void _ignored;
process.env["E2E_LOGISTICS_STAMP"] ??= String(Date.now());
const stamp = process.env["E2E_LOGISTICS_STAMP"];
const SELLER = `vendeur-log-${stamp}@test.sn`;
const BUYER = `acheteur-log-${stamp}@test.sn`;
const STORE = `Atelier Logistique ${stamp}`;
const PRODUCT = `Commode logistique ${stamp}`;

const sessions = new Map<string, APIRequestContext>();
async function post429(ctx: APIRequestContext, url: string, data: unknown) {
  let r = await ctx.post(url, { data });
  for (let i = 0; i < 8 && r.status() === 429; i++) { await new Promise((res) => setTimeout(res, 5000)); r = await ctx.post(url, { data }); }
  return r;
}
async function api(pw: Playwright, email: string): Promise<APIRequestContext> {
  const known = sessions.get(email);
  if (known) return known;
  const ctx = await pw.request.newContext({ baseURL: API });
  const r = await post429(ctx, "/api/v1/auth/login", { email, password: PW });
  expect(r.ok(), `login ${email}`).toBe(true);
  sessions.set(email, ctx);
  return ctx;
}
let fixture: Playwright;
test.beforeEach(({ playwright }) => { fixture = playwright; });
async function openUi(page: Page, app: string, email: string, path = "/") {
  const ctx = await api(fixture, email);
  await page.context().addCookies((await ctx.storageState()).cookies);
  await page.goto(`${app}${path}`);
}

test.describe.serial("logistique : centre logistique et application livreur", () => {
  let orderId = "";
  let sellerOrderId = "";
  let parcelId = "";
  let missionId = "";
  let deliveryCode = "";
  let ship: { fullName: string; phone: string; city: string; line: string };

  test("préparation : commande payée et prête à être collectée", async ({ playwright }) => {
    const anon = await playwright.request.newContext({ baseURL: API });
    expect((await post429(anon, "/api/v1/auth/register", { email: SELLER, password: PW, name: "Vendeur Logistique", role: "SELLER", storeName: STORE, city: "Dakar" })).status()).toBe(201);
    expect((await post429(anon, "/api/v1/auth/register", { email: BUYER, password: PW, name: "Acheteur Logistique", role: "BUYER" })).status()).toBe(201);
    const admin = await api(playwright, "admin@nakul.test");
    const stores = (await (await admin.get("/api/v1/admin/stores")).json()) as Array<{ id: string; name: string }>;
    const mine = stores.find((s) => s.name === STORE)!;
    expect((await admin.post(`/api/v1/admin/stores/${mine.id}/status`, { data: { status: "APPROVED" } })).ok()).toBe(true);

    const seller = await api(playwright, SELLER);
    const created = await seller.post("/api/v1/seller/products", { data: { title: PRODUCT, description: "Commode deux tiroirs en bois massif.", category: "Salon", priceMinor: 90000, stock: 3, published: true } });
    expect(created.status()).toBe(201);
    const productId = ((await created.json()) as { id: string }).id;
    expect((await admin.post(`/api/v1/admin/products/${productId}/moderate`, { data: { decision: "APPROVED" } })).ok()).toBe(true);

    const buyer = await api(playwright, BUYER);
    ship = { fullName: "Awa Diop", phone: "771234567", city: "Dakar", line: "Sicap 6" };
    const order = await buyer.post("/api/v1/orders", { headers: { "idempotency-key": `log-${stamp}` }, data: { items: [{ productId, quantity: 1 }], address: ship } });
    expect(order.status(), await order.text()).toBe(201);
    const body = (await order.json()) as { id: string; parcels: Array<{ id: string }> };
    orderId = body.id;
    sellerOrderId = body.parcels[0]!.id;
    expect((await buyer.post(`/dev/payments/${orderId}/simulate`, { data: { outcome: "success" } })).ok()).toBe(true);

    for (const action of ["accept", "prepare", "ready"]) {
      expect((await seller.post(`/api/v1/seller/orders/${sellerOrderId}/${action}`, {})).status(), action).toBe(200);
    }
  });

  test("dispatch : colis et mission créés, affectés à un livreur vérifié, la commande avance", async ({ playwright }) => {
    const logi = await api(playwright, "logistique@nakul.test");
    const overview = await logi.get("/api/v1/admin/logistics/overview");
    expect(overview.status()).toBe(200);
    const destination = { label: "Client", city: ship.city, line: ship.line, contactName: ship.fullName, phone: ship.phone, instructions: "" };
    const pickup = { label: "Atelier", city: "Dakar", line: "Zone B", contactName: "Vendeur", phone: "770000000", instructions: "" };
    const parcel = (await (await logi.post("/api/v1/admin/logistics/parcels", { data: { orderId, sellerOrderId, storeId: "seed", storeName: STORE, pickup, destination } })).json()) as { id: string };
    parcelId = parcel.id;
    const created = (await (await logi.post("/api/v1/admin/logistics/missions", { data: { type: "DELIVERY", parcelIds: [parcelId], pickup, destination } })).json()) as { mission: { id: string }; deliveryCode: string };
    missionId = created.mission.id;
    deliveryCode = created.deliveryCode;
    expect(deliveryCode).toMatch(/^\d{6}$/);

    const drivers = (await (await logi.get("/api/v1/admin/logistics/drivers")).json()) as Array<{ id: string; name: string; verification: string }>;
    const seeded = drivers.find((d) => d.name === "Livreur Test" && d.verification === "VERIFIED")!;
    expect(seeded).toBeTruthy();
    expect((await logi.post(`/api/v1/admin/logistics/missions/${missionId}/assign`, { data: { driverId: seeded.id } })).ok()).toBe(true);

    const seller = await api(playwright, SELLER);
    const so = (await (await seller.get("/api/v1/seller/orders")).json()) as Array<{ id: string; state: string }>;
    expect(so.find((x) => x.id === sellerOrderId)!.state).toBe("PICKUP_ASSIGNED");
  });

  test("interface admin : le centre logistique liste les livreurs et l'aperçu des missions", async ({ page }) => {
    await openUi(page, ADMIN, "logistique@nakul.test", "/repartition");
    await expect(page.getByRole("heading", { name: "Centre logistique" })).toBeVisible();
    await page.getByRole("button", { name: "Missions" }).click();
    const card = page.getByRole("listitem").filter({ hasText: /livreur Livreur Test/i }).first();
    await expect(card.getByText(/livreur Livreur Test/i)).toBeVisible();
    await page.getByRole("button", { name: "Livreurs" }).click();
    await expect(page.getByText("Livreur Test").first()).toBeVisible();
    await expect(page.getByText("Vérifié").first()).toBeVisible();
  });

  test("application livreur : accepter, collecter, livrer avec le code de remise", async ({ page, playwright }) => {
    await openUi(page, DRIVER, "livreur@nakul.test");
    await expect(page.getByText("Livreur Test")).toBeVisible();
    await page.getByRole("button", { name: "Accepter" }).click();
    await expect(page.getByRole("button", { name: /arrivé au point de collecte/i })).toBeVisible();
    await page.getByRole("button", { name: /arrivé au point de collecte/i }).click();
    // Collecte : cocher le colis puis confirmer
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: /confirmer la collecte/i }).click();
    await expect(page.getByRole("button", { name: /démarrer la livraison/i })).toBeVisible();
    await page.getByRole("button", { name: /démarrer la livraison/i }).click();
    await page.getByRole("button", { name: "Confirmer la livraison" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Code de remise").fill("000000");
    await dlg.getByRole("button", { name: "Valider" }).click();
    await expect(dlg.getByRole("alert")).toContainText(/invalide/i); // le serveur refuse un faux code
    await dlg.getByLabel("Code de remise").fill(deliveryCode);
    await dlg.getByRole("button", { name: "Valider" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText("Terminée").first()).toBeVisible();

    const seller = await api(playwright, SELLER);
    const so = (await (await seller.get("/api/v1/seller/orders")).json()) as Array<{ id: string; state: string }>;
    expect(so.find((x) => x.id === sellerOrderId)!.state).toBe("DELIVERED");
  });

  test("sécurité : routes logistiques réservées aux rôles habilités", async ({ playwright }) => {
    const anon = await playwright.request.newContext({ baseURL: API });
    expect((await anon.get("/api/v1/admin/logistics/overview")).status()).toBe(401);
    expect((await anon.get("/api/v1/driver/missions")).status()).toBe(401);
    const buyer = await api(playwright, BUYER);
    expect((await buyer.get("/api/v1/admin/logistics/overview")).status()).toBe(403);
    // Un compte acheteur normal n'est pas relié à un livreur.
    expect((await buyer.get("/api/v1/driver/me")).status()).toBe(403);
    const auditor = await api(playwright, "auditeur@nakul.test");
    expect((await auditor.get("/api/v1/admin/logistics/overview")).status()).toBe(200); // lecture seule
    expect((await auditor.post("/api/v1/admin/logistics/drivers", { data: { name: "X", phone: "770000000" } })).status()).toBe(403);
  });

  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["mobile", PIXEL]] as const) {
    test(`accessibilité : centre logistique et application livreur, ${label}`, async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      const found: string[] = [];
      for (const [app, email, path] of [[ADMIN, "logistique@nakul.test", "/repartition"], [DRIVER, "livreur@nakul.test", "/"]] as const) {
        await openUi(page, app, email, path);
        await page.goto(app + path, { waitUntil: "networkidle" });
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of r.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) found.push(`${app} → ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 1) found.push(`${app} → débordement horizontal de ${over}px`);
      }
      await ctx.close();
      expect(found).toEqual([]);
    });
  }
});
