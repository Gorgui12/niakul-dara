import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type APIRequestContext, type Page, type Playwright } from "@playwright/test";

// Centre d'administration : parcours réels contre l'API de test. Un vendeur et un acheteur dédiés sont créés ici
// pour ne pas modifier les données attendues par les autres spécifications (exécuté APRÈS elles : nom en « zz »).
const ADMIN = "http://localhost:5175";
const API = "http://localhost:3100";
const PW = "dev-password-123";
const { defaultBrowserType: _ignored, ...PIXEL } = devices["Pixel 5"];
void _ignored;
process.env["E2E_ADMIN_STAMP"] ??= String(Date.now());
const stamp = process.env["E2E_ADMIN_STAMP"];
const SELLER = `vendeur-adm-${stamp}@test.sn`;
const BUYER = `acheteur-adm-${stamp}@test.sn`;
const STORE = `Atelier Admin ${stamp}`;
const PRODUCT = `Commode ${stamp}`;

// L'API limite les connexions par IP : une seule connexion par compte, session réutilisée.
const sessions = new Map<string, APIRequestContext>();
/** Le limiteur de connexion/inscription (0,2/s par IP) peut être vide après les autres fichiers : on attend un jeton. */
async function post429(ctx: APIRequestContext, url: string, data: unknown) {
  let r = await ctx.post(url, { data });
  for (let i = 0; i < 8 && r.status() === 429; i++) {
    await new Promise((res) => setTimeout(res, 5000));
    r = await ctx.post(url, { data });
  }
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
async function ui(page: Page, email: string, path = "/") {
  const ctx = await api(fixture, email);
  await page.context().addCookies((await ctx.storageState()).cookies);
  await page.goto(`${ADMIN}${path}`);
}
const link = (page: Page, name: string) => page.getByRole("navigation", { name: /administration/i }).getByRole("link", { name, exact: true });

test.describe.serial("administration : parcours complets", () => {
  let storeId = "";
  let productId = "";
  let orderId = "";

  test("préparation : vendeur et acheteur dédiés", async ({ playwright }) => {
    const anon = await playwright.request.newContext({ baseURL: API });
    expect((await post429(anon, "/api/v1/auth/register", { email: SELLER, password: PW, name: "Vendeur Admin", role: "SELLER", storeName: STORE, city: "Dakar" })).status()).toBe(201);
    expect((await post429(anon, "/api/v1/auth/register", { email: BUYER, password: PW, name: "Acheteur Admin", role: "BUYER" })).status()).toBe(201);
    const admin = await api(playwright, "admin@nakul.test");
    const list = (await (await admin.get(`/api/v1/admin/sellers?q=${encodeURIComponent(stamp)}`)).json()) as { items: Array<{ id: string; status: string }> };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]!.status).toBe("PENDING");
    storeId = list.items[0]!.id;
  });

  test("sécurité : anonyme 401, vendeur/acheteur 403, rôles hors périmètre 403, identifiants modifiés sans effet", async ({ playwright }) => {
    const anon = await playwright.request.newContext({ baseURL: API });
    for (const p of ["/api/v1/admin/summary", "/api/v1/admin/sellers", "/api/v1/admin/payments", "/api/v1/admin/audit", "/api/v1/admin/staff"]) expect((await anon.get(p)).status(), p).toBe(401);
    const buyer = await api(playwright, BUYER);
    const seller = await api(playwright, SELLER);
    for (const c of [buyer, seller]) {
      for (const p of ["/api/v1/admin/summary", "/api/v1/admin/orders", "/api/v1/admin/finance", "/api/v1/admin/audit", `/api/v1/admin/sellers/${storeId}`]) expect((await c.get(p)).status(), p).toBe(403);
      expect((await c.post(`/api/v1/admin/sellers/${storeId}/decision`, { data: { decision: "APPROVE" } })).status()).toBe(403);
      expect((await c.patch("/api/v1/admin/staff/usr_x", { data: { staffRole: "SUPER_ADMIN", reason: "pirate" } })).status()).toBe(403);
    }
    const mod = await api(playwright, "moderateur@nakul.test");
    expect((await mod.get("/api/v1/admin/payments")).status()).toBe(403);
    expect((await mod.get("/api/v1/admin/audit")).status()).toBe(403);
    expect((await mod.post(`/api/v1/admin/sellers/${storeId}/decision`, { data: { decision: "APPROVE" } })).status()).toBe(403);
    expect((await mod.get("/ops/queue")).status()).toBe(403);
    const fin = await api(playwright, "finance@nakul.test");
    expect((await fin.get("/api/v1/admin/payments")).status()).toBe(200);
    expect((await fin.post("/api/v1/admin/products/prd_inconnu/moderate", { data: { decision: "APPROVED" } })).status()).toBe(403);
    const aud = await api(playwright, "auditeur@nakul.test");
    expect((await aud.get(`/api/v1/admin/sellers/${storeId}`)).status()).toBe(200);
    expect((await aud.post(`/api/v1/admin/sellers/${storeId}/decision`, { data: { decision: "APPROVE" } })).status()).toBe(403);
    expect((await aud.get("/api/v1/admin/audit")).status()).toBe(200);
    const admin = await api(playwright, "admin@nakul.test");
    expect((await admin.get("/api/v1/admin/sellers/sto_inexistant")).status()).toBe(404);
    // se retirer ses propres accès : refusé par le serveur
    const me = (await (await admin.get("/api/v1/auth/me")).json()) as { user: { id: string } };
    expect((await admin.patch(`/api/v1/admin/staff/${me.user.id}`, { data: { staffRole: "AUDITOR", reason: "test" } })).status()).toBe(403);
  });

  test("interface : un acheteur n'entre pas dans l'administration", async ({ page }) => {
    await page.waitForTimeout(12_000); // le limiteur de connexion peut être vide après les autres fichiers
    await page.goto(`${ADMIN}/connexion`);
    await page.getByLabel("Adresse e-mail").fill(BUYER);
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByText(/n'a pas accès à cet espace/i).first()).toBeVisible();
  });

  test("tableau de bord : rôle, navigation, priorités réelles avec lien de résolution", async ({ page }) => {
    await ui(page, "admin@nakul.test");
    await expect(page.getByRole("heading", { name: "Tableau de bord" })).toBeVisible();
    await expect(page.getByText("Super administrateur")).toBeVisible();
    for (const n of ["Boutiques", "Catalogue", "Commandes", "Finances", "Journal d'audit", "Accès du personnel"]) await expect(link(page, n)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Actions prioritaires" })).toBeVisible();
    const card = page.getByRole("listitem").filter({ hasText: "Vendeurs à vérifier" });
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: "Ouvrir" }).click();
    await expect(page).toHaveURL(/\/boutiques\?statut=PENDING/);
    await expect(page.getByText(STORE)).toBeVisible();
  });

  test("vendeurs : validation, suspension motivée, historique, réactivation", async ({ page, playwright }) => {
    await ui(page, "admin@nakul.test", `/boutiques?q=${stamp}`);
    const row = page.getByRole("listitem").filter({ hasText: STORE });
    await row.getByRole("button", { name: "Valider" }).click();
    await expect(row.getByText("Validée")).toBeVisible();
    await row.getByRole("link", { name: "Dossier" }).click();
    await page.getByRole("button", { name: "Suspendre" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("button", { name: "Confirmer" })).toBeVisible();
    await dlg.getByRole("button", { name: "Confirmer" }).click(); // motif vide : rien n'est envoyé
    await expect(dlg.getByText(/motif obligatoire/i)).toBeVisible();
    await dlg.getByLabel("Motif").fill("Contrôle qualité en cours");
    await dlg.getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByText("Suspendre : enregistré.")).toBeVisible();
    await expect(page.getByText("Suspendue", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Motif : Contrôle qualité en cours")).toBeVisible();
    const seller = await api(playwright, SELLER);
    const me = (await (await seller.get("/api/v1/seller/me")).json()) as { store: { status: string; reviewNote: string } };
    expect(me.store.status).toBe("SUSPENDED");
    expect(me.store.reviewNote).toBe("Contrôle qualité en cours");
    expect((await seller.get("/api/v1/seller/catalog")).status()).toBe(403);
    await page.getByRole("button", { name: "Réactiver" }).click();
    await page.getByRole("dialog").getByLabel("Motif").fill("Contrôle terminé");
    await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByText("Réactiver : enregistré.")).toBeVisible();
    expect((await seller.get("/api/v1/seller/catalog")).status()).toBe(200);
  });

  test("modération : rejet motivé vu du vendeur, puis approbation depuis la fiche, historique conservé", async ({ page, playwright }) => {
    const seller = await api(playwright, SELLER);
    const created = await seller.post("/api/v1/seller/products", { data: { title: PRODUCT, description: "Commode quatre tiroirs en bois massif.", category: "Chambre", priceMinor: 120000, stock: 5, published: true } });
    expect(created.status()).toBe(201);
    productId = ((await created.json()) as { id: string }).id;
    await ui(page, "moderateur@nakul.test", "/moderation");
    const card = page.getByRole("listitem").filter({ hasText: PRODUCT });
    await card.getByRole("button", { name: "Rejeter" }).click();
    await page.getByRole("dialog").getByLabel("Motif du rejet").fill("Dimensions manquantes");
    await page.getByRole("dialog").getByRole("button", { name: /confirmer le rejet/i }).click();
    await expect(card).toBeHidden();
    const mine = (await (await seller.get("/api/v1/seller/products")).json()) as Array<{ id: string; moderation: string; moderationNote: string; title: string }>;
    const p = mine.find((x) => x.id === productId)!;
    expect(p).toMatchObject({ moderation: "REJECTED", moderationNote: "Dimensions manquantes", title: PRODUCT });
    // Le modérateur ne voit ni la finance ni l'audit
    await expect(link(page, "Finances")).toHaveCount(0);
    await expect(link(page, "Journal d'audit")).toHaveCount(0);
    // approbation depuis la fiche (admin)
    await ui(page, "admin@nakul.test", `/catalogue/${productId}`);
    await expect(page.getByText("Motif enregistré : Dimensions manquantes")).toBeVisible();
    await page.getByRole("button", { name: "Approuver" }).click();
    await expect(page.getByText("Produit approuvé.")).toBeVisible();
    await expect(page.getByText(/Rejeté/).first()).toBeVisible(); // l'historique garde le rejet
  });

  test("commande : paiement confirmé par le prestataire, détail, chronologie, masquage des données client, escalade", async ({ page, playwright }) => {
    const buyer = await api(playwright, BUYER);
    const r = await buyer.post("/api/v1/orders", { headers: { "idempotency-key": `adm-${stamp}-0001` }, data: { items: [{ productId, quantity: 1 }], address: { fullName: "Awa Diop", phone: "771234567", city: "Dakar", line: "Sicap 6" } } });
    expect(r.status(), await r.text()).toBe(201);
    orderId = ((await r.json()) as { id: string }).id;
    expect((await buyer.post(`/dev/payments/${orderId}/simulate`, { data: { outcome: "success" } })).ok()).toBe(true);
    await ui(page, "admin@nakul.test", `/commandes?q=${orderId}`);
    const row = page.getByRole("listitem").filter({ hasText: orderId });
    await expect(row.getByText(/Paiement : /)).toBeVisible();
    await row.getByRole("link", { name: orderId }).click();
    await expect(page.getByRole("heading", { name: orderId })).toBeVisible();
    await expect(page.getByText(/Colis .* : PAID/)).toBeVisible();
    await expect(page.getByText("Commande créée")).toBeVisible();
    await expect(page.getByText(/Écritures du registre/)).toBeVisible();
    await page.getByRole("button", { name: "Escalader au support" }).click();
    await page.getByRole("dialog").getByLabel("Raison de l'escalade").fill("Vérifier le délai de préparation");
    await page.getByRole("dialog").getByRole("button", { name: "Escalader" }).click();
    await expect(page.getByText(/Escalade enregistrée/)).toBeVisible();
    await expect(page.getByText(/Escalade par Admin Dev/)).toBeVisible();
    // un agent de support voit le cas dans sa file ; l'auditeur voit la commande sans les données du client
    const sup = await api(playwright, "support@nakul.test");
    const queue = (await (await sup.get("/ops/queue")).json()) as Array<{ kind: string; orderId: string }>;
    expect(queue.some((c) => c.kind === "MANUAL_ESCALATION" && c.orderId === orderId)).toBe(true);
    const supOrder = (await (await sup.get(`/api/v1/admin/orders/${orderId}`)).json()) as { buyer: { name: string; masked: boolean }; payment: Record<string, unknown> };
    expect(supOrder.buyer).toMatchObject({ name: "Acheteur Admin", masked: false });
    expect(supOrder.payment).not.toHaveProperty("providerReference");
    const aud = await api(playwright, "auditeur@nakul.test");
    const audOrder = (await (await aud.get(`/api/v1/admin/orders/${orderId}`)).json()) as { buyer: { name: string | null; masked: boolean; address: unknown } };
    expect(audOrder.buyer).toEqual({ id: expect.any(String), name: null, email: null, address: null, masked: true });
  });

  test("finances : paiements lus (finance), soldes distincts, aucune action financière exposée", async ({ page, playwright }) => {
    const fin = await api(playwright, "finance@nakul.test");
    const pays = (await (await fin.get(`/api/v1/admin/payments?q=${orderId}`)).json()) as { items: Array<{ orderId: string; status: string; capturedMinor: number; providerReference: string }> };
    expect(pays.items[0]).toMatchObject({ orderId, status: "SUCCEEDED" });
    expect(pays.items[0]!.capturedMinor).toBeGreaterThan(0);
    await ui(page, "admin@nakul.test", "/finances");
    await expect(page.getByText(/ne s'additionnent pas/)).toBeVisible();
    await expect(page.getByText("Fonds clients détenus")).toBeVisible();
    await expect(page.getByText(/équilibre débit\/crédit : vérifié/)).toBeVisible();
    await expect(page.getByRole("button", { name: /verser|rembourser|payer/i })).toHaveCount(0);
    await page.goto(`${ADMIN}/finances/paiements?q=${orderId}`);
    await expect(page.getByText(/Fournisseur : fake/)).toBeVisible();
  });

  test("audit : toutes les décisions sont tracées, chaîne vérifiée", async ({ page, playwright }) => {
    await ui(page, "admin@nakul.test", "/audit");
    await expect(page.getByText(/Chaîne d'intégrité vérifiée/)).toBeVisible();
    for (const t of ["Boutique suspendue", "Boutique réactivée", "Produit rejeté", "Produit approuvé", "Commande escaladée", "Accès refusé"]) await expect(page.getByText(t).first()).toBeVisible();
    await expect(page.getByText("Motif : Dimensions manquantes")).toBeVisible();
    const aud = await api(playwright, "auditeur@nakul.test");
    const page1 = (await (await aud.get("/api/v1/admin/audit?action=STORE_SUSPEND")).json()) as { items: Array<{ detail: { reason: string; before: { status: string }; after: { status: string } } }>; intact: boolean };
    expect(page1.intact).toBe(true);
    expect(page1.items[0]!.detail).toMatchObject({ reason: "Contrôle qualité en cours", before: { status: "APPROVED" }, after: { status: "SUSPENDED" } });
    expect(JSON.stringify(page1)).not.toMatch(/password|secret|token/i);
  });

  test("accès : révocation motivée coupe les sessions et la connexion, puis rétablissement", async ({ page, playwright }) => {
    const aud = await api(playwright, "auditeur@nakul.test");
    await ui(page, "admin@nakul.test", "/acces");
    const card = page.getByRole("listitem").filter({ hasText: "auditeur@nakul.test" });
    await card.getByRole("button", { name: "Révoquer l'accès" }).click();
    await page.getByRole("dialog").getByLabel("Motif").fill("Fin de mission d'audit");
    await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByText(/Accès révoqué : les sessions ouvertes sont coupées/)).toBeVisible();
    expect((await aud.get("/api/v1/admin/summary")).status()).toBe(401); // session coupée
    const retry = await playwright.request.newContext({ baseURL: API });
    expect((await post429(retry, "/api/v1/auth/login", { email: "auditeur@nakul.test", password: PW })).status()).toBe(401);
    await card.getByRole("button", { name: "Rétablir l'accès" }).click();
    await page.getByRole("dialog").getByLabel("Motif").fill("Mission prolongée");
    await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByText("Accès rétabli.")).toBeVisible();
    await page.waitForTimeout(8000); // jeton du limiteur de connexion (0,2/s par IP)
    expect((await post429(retry, "/api/v1/auth/login", { email: "auditeur@nakul.test", password: PW })).status()).toBe(200);
  });
});

const PAGES = ["/", "/boutiques", "/catalogue", "/moderation", "/commandes", "/logistique", "/finances", "/finances/paiements", "/litiges", "/cas", "/audit", "/acces", "/bientot"];
test.describe("administration : responsive et accessibilité", () => {
  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["mobile", PIXEL]] as const) {
    test(`axe et débordement horizontal, ${label}`, async ({ browser, playwright }) => {
      fixture = playwright;
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      await ui(page, "admin@nakul.test");
      const found: string[] = [];
      for (const p of PAGES) {
        await page.goto(ADMIN + p, { waitUntil: "networkidle" });
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of r.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) found.push(`${p} → ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " «" + n.html.slice(0, 90) + "» " + (n.any[0]?.message ?? "").slice(0, 110)).join(" | ")}`);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 1) found.push(`${p} → débordement horizontal de ${over}px`);
      }
      await ctx.close();
      expect(found).toEqual([]);
    });
  }
});
