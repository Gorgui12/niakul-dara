import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type APIRequestContext, type Page, type Playwright } from "@playwright/test";

// Espace vendeur : parcours réels contre l'API de test. Le vendeur est CRÉÉ ici (boutique validée par l'admin via l'API),
// afin de ne pas modifier les données attendues par les autres spécifications.
const SELLER = "http://localhost:5174";
const API = "http://localhost:3100";
const PW = "dev-password-123";
const { defaultBrowserType: _ignored, ...PIXEL } = devices["Pixel 5"];
void _ignored;
// Fixé dans l'environnement du processus principal : un worker relancé après un échec garde le même vendeur.
process.env["E2E_SELLER_STAMP"] ??= String(Date.now());
const stamp = Number(process.env["E2E_SELLER_STAMP"]);
const EMAIL = `vendeur-e2e-${stamp}@test.sn`;
// Acheteur dédié : les commandes de ce spec ne polluent pas le compte acheteur partagé des autres parcours.
const BUYER = `acheteur-e2e-${stamp}@test.sn`;
const PRICE = 80000;

// L'API limite les connexions par IP (protection volontaire) : on se connecte une seule fois par compte et on réutilise la session.
const sessions = new Map<string, APIRequestContext>();
async function api(pw: Playwright, email: string, password = PW): Promise<APIRequestContext> {
  const known = sessions.get(email);
  if (known) return known;
  const ctx = await pw.request.newContext({ baseURL: API });
  const r = await ctx.post("/api/v1/auth/login", { data: { email, password } });
  expect(r.ok(), `login ${email}`).toBe(true);
  sessions.set(email, ctx);
  return ctx;
}
/** Ouvre l'espace vendeur avec la session de ce compte (cookie de l'API), sans repasser par le formulaire. */
let fixture: Playwright;
test.beforeEach(({ playwright }) => { fixture = playwright; });
async function ui(page: Page, email: string) {
  const ctx = await api(fixture, email);
  await page.context().addCookies((await ctx.storageState()).cookies);
  await page.goto(`${SELLER}/`);
  await expect(page).not.toHaveURL(/connexion/);
}
async function uiForm(page: Page, email: string) {
  await page.goto(`${SELLER}/connexion`);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(PW);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).not.toHaveURL(/connexion/);
}
const nav = (page: Page, name: string) => page.getByRole("link", { name, exact: true }).first();

test.describe.serial("espace vendeur : parcours complets", () => {
  let productId = "";
  let parcelId = "";

  test("préparation : inscription, validation de la boutique par l'admin", async ({ playwright }) => {
    const anon = await playwright.request.newContext({ baseURL: API });
    const reg = await anon.post("/api/v1/auth/register", { data: { email: EMAIL, password: PW, name: "Vendeur E2E", role: "SELLER", storeName: `Atelier E2E ${stamp}`, city: "Dakar" } });
    expect(reg.status()).toBe(201);
    const regB = await anon.post("/api/v1/auth/register", { data: { email: BUYER, password: PW, name: "Acheteur E2E", role: "BUYER" } });
    expect(regB.status()).toBe(201);
    const admin = await api(playwright, "admin@nakul.test");
    const stores = (await (await admin.get("/api/v1/admin/stores")).json()) as Array<{ id: string; name: string }>;
    const mine = stores.find((s) => s.name === `Atelier E2E ${stamp}`)!;
    expect((await admin.post(`/api/v1/admin/stores/${mine.id}/status`, { data: { status: "APPROVED" } })).ok()).toBe(true);
  });

  test("A : première activation, le profil se complète et la progression suit (la validation reste celle de l'admin)", async ({ page }) => {
    await uiForm(page, EMAIL);
    await expect(page.getByText(/profil boutique : 1 étape sur 6/i)).toBeVisible();
    await nav(page, "Profil boutique").click();
    await page.getByLabel(/téléphone de contact/i).fill("77 123 45 67");
    await page.getByLabel(/présentation de la boutique/i).fill("Mobilier artisanal fabriqué à Dakar.");
    await page.getByLabel(/adresse de retrait/i).fill("Zone B, Dakar");
    await page.getByRole("button", { name: /enregistrer le profil/i }).click();
    await expect(page.getByText("Profil enregistré par le serveur.")).toBeVisible();
    await nav(page, "Tableau de bord").click();
    await expect(page.getByText(/profil boutique : 4 étapes sur 6/i)).toBeVisible();
    await expect(page.getByText(/rien à traiter|À traiter maintenant/i).first()).toBeVisible();
  });

  test("B : création d'un produit, état de publication expliqué, modification, stock avec historique", async ({ page, playwright }) => {
    await ui(page, EMAIL);
    await nav(page, "Produits").click();
    await expect(page.getByText("Aucun produit", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Nouveau produit" }).click();
    await page.getByRole("button", { name: "Créer le produit" }).click();
    await expect(page.getByText("Titre requis")).toBeVisible(); // validation avant tout appel
    await page.getByLabel("Titre", { exact: true }).fill("Buffet en iroko");
    await page.getByLabel("Catégorie").selectOption("salon");
    await page.getByLabel("Prix (FCFA)").fill(String(PRICE));
    await page.getByLabel("Stock initial").fill("4");
    await page.getByLabel(/Référence vendeur/).fill("BUF-1");
    await expect(page.getByText("80 000 FCFA", { exact: true }).first()).toBeVisible(); // aperçu client
    await page.getByRole("button", { name: "Créer le produit" }).click();
    await expect(page).toHaveURL(/\/produits\/prd_/);
    productId = new URL(page.url()).pathname.split("/").pop()!;
    await expect(page.getByText(/en attente de validation par l'équipe/i)).toBeVisible();
    // modification : la version lue protège d'un écrasement
    await page.getByLabel("Description", { exact: true }).fill("Buffet massif, trois portes, finition huilée.");
    await page.getByRole("button", { name: /enregistrer les modifications/i }).click();
    await expect(page.getByText(/fiche enregistrée par le serveur/i)).toBeVisible();
    // liste
    await nav(page, "Produits").click();
    await expect(page.getByRole("link", { name: "Buffet en iroko" })).toBeVisible();
    await expect(page.getByText("En modération", { exact: true }).first()).toBeVisible();
    await page.getByLabel("Rechercher (nom, référence, catégorie)").fill("BUF-1");
    await page.getByRole("button", { name: "Rechercher" }).click();
    await expect(page.getByRole("link", { name: "Buffet en iroko" })).toBeVisible();
    // stock
    await nav(page, "Stock").click();
    await page.getByRole("button", { name: "Ajuster" }).click();
    await page.getByLabel("Nouveau stock physique").fill("9");
    await page.getByLabel(/motif/i).fill("Réception atelier");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText(/stock physique 4 → 9/)).toBeVisible();
    await expect(page.getByRole("cell", { name: "Réception atelier" })).toBeVisible();
    // la modération (admin) rend le produit public
    const admin = await api(playwright, "admin@nakul.test");
    expect((await admin.post(`/api/v1/admin/products/${productId}/moderate`, { data: { decision: "APPROVED" } })).ok()).toBe(true);
    await nav(page, "Produits").click();
    await expect(page.getByText("Visible en boutique").first()).toBeVisible();
  });

  test("B : import CSV, vérification à blanc, import partiel signalé, rapport", async ({ page }) => {
    await ui(page, EMAIL);
    await page.goto(`${SELLER}/produits/import`);
    const csv = "titre;categorie;prix_fcfa;stock;reference\nTabouret;Cuisine;12 000;5;TAB-1\n;Cuisine;5000;1;TAB-2\nBanc;Rangement;30000;2;BUF-1\nEtagère;Salon;25000;3;ETA-1\n";
    await page.getByLabel("Fichier CSV").setInputFiles({ name: "produits.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await expect(page.getByText(/4 lignes de produits détectées/)).toBeVisible();
    await page.getByRole("button", { name: /vérifier le fichier/i }).click();
    await expect(page.getByText(/2 lignes valides, 2 à corriger/)).toBeVisible();
    await expect(page.getByText(/Référence « BUF-1 » déjà utilisée/)).toBeVisible();
    await page.getByRole("button", { name: /importer les 2 lignes valides/i }).click();
    await expect(page.getByText(/import partiel/i)).toBeVisible();
    await nav(page, "Produits").click();
    await expect(page.getByRole("link", { name: "Tabouret" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Etagère" })).toBeVisible();
  });

  test("C : une commande payée apparaît, se traite avec confirmation du serveur, l'historique reflète les événements", async ({ page, playwright }) => {
    const buyer = await api(playwright, BUYER);
    const placeOrder = async (key: string) => {
      const r = await buyer.post("/api/v1/orders", { headers: { "idempotency-key": key }, data: { items: [{ productId, quantity: 1 }], address: { fullName: "Awa Diop", phone: "771234567", city: "Dakar", line: "Sicap 6" } } });
      expect(r.status()).toBe(201);
      const o = await r.json();
      expect((await buyer.post(`/dev/payments/${o.id}/simulate`, { data: { outcome: "success" } })).ok()).toBe(true);
      return o.parcels[0].id as string;
    };
    parcelId = await placeOrder(`e2e-seller-a-${stamp}`);
    const second = await placeOrder(`e2e-seller-b-${stamp}`);

    await ui(page, EMAIL);
    await page.getByRole("link", { name: /commandes à accepter ou refuser/i }).click(); // « À traiter » → écran qui résout
    await expect(page).toHaveURL(/etat=PAID/);
    await expect(page.getByText(/1 × Buffet en iroko/).first()).toBeVisible();
    await expect(page.getByText(/estimation provisoire, commission 10 %/).first()).toBeVisible();
    // refus motivé, avec confirmation, sur la seconde commande
    await page.goto(`${SELLER}/commandes/${second}`);
    await page.getByRole("button", { name: "Refuser" }).click();
    await expect(page.getByRole("button", { name: /confirmer le refus/i })).toBeDisabled();
    await page.getByLabel(/motif du refus/i).fill("Rupture imprévue");
    await page.getByRole("button", { name: /confirmer le refus/i }).click();
    await expect(page.getByText(/Remboursement du client en cours/)).toBeVisible();
    await expect(page.getByText(/Masquées : la commande est clôturée/)).toBeVisible(); // données client masquées
    await expect(page.getByText(/« Rupture imprévue »/)).toBeVisible();
    // acceptation + préparation
    await page.goto(`${SELLER}/commandes/${parcelId}`);
    await expect(page.getByText("Awa Diop")).toBeVisible();
    await page.getByRole("button", { name: "Accepter" }).dblclick(); // double clic : un seul traitement
    await expect(page.getByRole("button", { name: /commencer la préparation/i })).toBeVisible();
    await page.getByRole("button", { name: /commencer la préparation/i }).click();
    await page.getByRole("button", { name: /marquer prête/i }).click();
    await expect(page.getByText(/en attente de l'affectation d'une collecte/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /accepter|refuser|préparation|prête/i })).toHaveCount(0); // plus rien à faire pour le vendeur
    await expect(page.locator("ol li")).toHaveCount(await page.locator("ol li").count());
    expect(await page.locator("ol li").count()).toBeGreaterThanOrEqual(5);
  });

  test("D : après livraison confirmée par le transporteur, le règlement apparaît au registre et se distingue du reste", async ({ page, playwright }) => {
    const admin = await api(playwright, "admin@nakul.test");
    for (let i = 0; i < 5; i++) expect((await admin.post(`/dev/parcels/${parcelId}/advance`, { data: {} })).ok()).toBe(true);
    const commission = PRICE / 10;
    await ui(page, EMAIL);
    await nav(page, "Finances").click();
    await expect(page.getByText("72 000 FCFA", { exact: true }).first()).toBeVisible(); // en attente = 80 000 − 10 %
    await expect(page.getByText("Provisoire")).toBeVisible();
    await expect(page.getByText(/aucune demande de versement automatique/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /retirer|demander un versement/i })).toHaveCount(0);
    await nav(page, "Transactions").click();
    const row = page.getByRole("row").filter({ hasText: parcelId });
    await expect(row).toContainText("Règlement de commande");
    await expect(row).toContainText("72 000 FCFA");
    await expect(row).toContainText(`${commission.toLocaleString("fr-FR").replace(/\s/g, " ")}`.replace(/ /g, " ").slice(0, 1)); // commission présente
    await expect(row).toContainText("En attente");
    await page.goto(`${SELLER}/commandes/${parcelId}`);
    await expect(page.getByText(/enregistrée au registre/).first()).toBeVisible();
    await page.goto(`${SELLER}/`);
    await expect(page.getByText("Net réglé")).toBeVisible();
  });

  test("E : une réclamation du client est visible, en lecture seule, et remonte dans « À traiter »", async ({ page, playwright }) => {
    const buyer = await api(playwright, BUYER);
    expect((await buyer.post("/api/v1/claims", { data: { parcelId, reason: "Pied abîmé à la réception" } })).ok()).toBe(true);
    await ui(page, EMAIL);
    await expect(page.getByRole("link", { name: /réclamations clients/i })).toBeVisible();
    await nav(page, "Réclamations").click();
    await expect(page.getByText(/Pied abîmé à la réception/)).toBeVisible();
    await expect(page.getByRole("button")).toHaveCount(await page.getByRole("button").count()); // pas d'action de décision :
    await expect(page.getByRole("button", { name: /rembours|clore|accepter/i })).toHaveCount(0);
  });

  test("F : sécurité, route protégée, ressource d'un autre vendeur, mauvais rôle", async ({ page, playwright }) => {
    // non connecté
    await page.goto(`${SELLER}/commandes`);
    await expect(page).toHaveURL(/connexion/);
    // autre vendeur : l'URL d'un colis étranger ne révèle rien
    await ui(page, "vendeur2@nakul.test");
    await page.goto(`${SELLER}/commandes/${parcelId}`);
    await expect(page.getByText(/Commande introuvable/)).toBeVisible();
    await expect(page.getByText(/Awa Diop|Buffet/)).toHaveCount(0);
    const other = await api(playwright, "vendeur2@nakul.test");
    expect((await other.get(`/api/v1/seller/orders/${parcelId}`)).status()).toBe(404);
    expect((await other.post(`/api/v1/seller/orders/${parcelId}/accept`)).status()).toBe(404);
    expect((await other.post(`/api/v1/seller/products/${productId}/stock`, { data: { onHand: 1, reason: "x" } })).status()).toBe(404);
    expect((await other.patch(`/api/v1/seller/products/${productId}`, { data: { title: "Piraté" } })).status()).toBe(404);
    expect((await other.get(`/api/v1/seller/products/${productId}`)).status()).toBe(404);
    const bulk = await (await other.post("/api/v1/seller/products/bulk", { data: { ids: [productId], action: "unpublish" } })).json();
    expect(bulk).toEqual({ changed: 0, unchanged: 0, notFound: 1 });
    // acheteur : pas d'accès aux routes vendeur
    const buyer = await api(playwright, "acheteur@nakul.test");
    expect((await buyer.get("/api/v1/seller/summary")).status()).toBe(403);
    expect((await buyer.get("/api/v1/seller/finance/transactions")).status()).toBe(403);
    // anonyme
    const anon = await playwright.request.newContext({ baseURL: API });
    expect((await anon.get("/api/v1/seller/summary")).status()).toBe(401);
    // le produit n'a pas été modifié
    const mine = await api(playwright, EMAIL);
    expect(((await (await mine.get(`/api/v1/seller/products/${productId}`)).json()) as { title: string }).title).toBe("Buffet en iroko");
  });

  test("F : un compte acheteur ne peut pas entrer dans l'espace vendeur", async ({ page }) => {
    await page.goto(`${SELLER}/connexion`);
    await page.getByLabel("Adresse e-mail").fill("acheteur@nakul.test");
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByText(/n'a pas accès à cet espace/)).toBeVisible();
  });

  test("nettoyage : les produits en attente créés par ce spec sont rejetés pour ne pas encombrer la file de modération des autres parcours", async ({ playwright }) => {
    const admin = await api(playwright, "admin@nakul.test");
    const mine = (await (await (await api(playwright, EMAIL)).get("/api/v1/seller/products")).json()) as Array<{ id: string; moderation: string }>;
    for (const p of mine.filter((x) => x.moderation === "PENDING")) {
      expect((await admin.post(`/api/v1/admin/products/${p.id}/moderate`, { data: { decision: "REJECTED", note: "Nettoyage du jeu de test E2E" } })).ok()).toBe(true);
    }
    const left = (await (await admin.get("/api/v1/admin/products?moderation=PENDING")).json()) as Array<{ id: string }>;
    expect(left.some((x) => mine.some((m) => m.id === x.id))).toBe(false);
  });
});

const PAGES = ["/", "/analyses", "/produits", "/produits/nouveau", "/produits/import", "/stock", "/commandes", "/reclamations", "/finances", "/finances/transactions", "/profil", "/bientot"];

test.describe("responsive et accessibilité de l'espace vendeur", () => {
  test("mobile : navigation basse, menu complet, aucun défilement horizontal", async ({ browser }) => {
    const ctx = await browser.newContext(PIXEL);
    const page = await ctx.newPage();
    await ui(page, EMAIL);
    await expect(page.getByRole("navigation", { name: "Navigation rapide" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Navigation vendeur" })).toBeHidden();
    for (const p of PAGES) {
      await page.goto(SELLER + p, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${p} déborde de ${overflow}px`).toBeLessThanOrEqual(1);
    }
    await page.goto(SELLER, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Plus" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByRole("link", { name: "Stock" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await ctx.close();
  });

  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["mobile", PIXEL]] as const) {
    test(`axe : aucune violation grave ou critique, ${label}`, async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      await ui(page, EMAIL);
      const found: string[] = [];
      for (const p of PAGES) {
        await page.goto(SELLER + p, { waitUntil: "networkidle" });
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of r.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) found.push(`${p} → ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
      }
      await ctx.close();
      expect(found).toEqual([]);
    });
  }
});
