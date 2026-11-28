import { expect, test, type Page } from "@playwright/test";

const STORE = "http://localhost:5173";
const SELLER = "http://localhost:5174";
const ADMIN = "http://localhost:5175";
const PW = "dev-password-123";

async function login(page: Page, base: string, email: string) {
  await page.goto(`${base}/connexion`);
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(PW);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).not.toHaveURL(/connexion/); // la session est posée avant de continuer
}

test.describe.serial("parcours d'achat bout en bout (API réelle, mode test)", () => {
  let orderId = "";

  test("l'acheteur trouve un produit, le met au panier et commande", async ({ page }) => {
    await page.goto(STORE);
    await expect(page.getByText("Environnement de TEST")).toBeVisible();
    await page.getByRole("search").first().getByRole("combobox").fill("Canapé");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/recherche\?q=/);
    await page.getByRole("link", { name: /Canapé 3 places/ }).first().click();
    await expect(page.getByRole("heading", { name: "Canapé 3 places" })).toBeVisible();
    await expect(page.getByText("210 cm", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Ajouter au panier" }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.getByRole("link", { name: /Voir le panier|Panier/ }).first().click();
    await expect(page.getByTestId("cart-total")).toContainText("287 000 FCFA"); // 285 000 + 2 000 de livraison, calculé par le serveur

    await page.getByRole("link", { name: /passer la commande/i }).click();
    await expect(page).toHaveURL(/connexion/); // il faut être connecté
    await page.getByLabel("Adresse e-mail").fill("acheteur@nakul.test");
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(/\/commande$/); // retour à l'étape demandée après connexion (paramètre ?next)
    await page.getByLabel("Téléphone").fill("77 123 45 67");
    await page.getByLabel(/Adresse \(quartier/).fill("Sicap Liberté 6, villa 12");
    await page.getByRole("button", { name: /Confirmer la commande/ }).dblclick(); // double clic volontaire : une seule commande
    await expect(page).toHaveURL(/\/commandes\/ord_/);
    orderId = page.url().split("/").pop()!;
    await expect(page.getByText(/pas encore payée/i)).toBeVisible();
    await expect(page.getByText("Paiement confirmé par le prestataire.")).toHaveCount(0);

    await page.goto(`${STORE}/commandes`);
    await expect(page.getByRole("link", { name: /Commande ord_/ })).toHaveCount(1);
  });

  test("le paiement n'est confirmé que par la notification du prestataire (simulée)", async ({ page }) => {
    await login(page, STORE, "acheteur@nakul.test");
    await page.goto(`${STORE}/commandes/${orderId}`);
    await page.getByRole("button", { name: "Simuler un paiement réussi" }).click();
    await expect(page.getByText("Paiement confirmé par le prestataire.")).toBeVisible();
    await expect(page.getByText("Payée — en attente du vendeur").first()).toBeVisible();
  });

  test("le vendeur propriétaire voit et traite la commande", async ({ page }) => {
    await login(page, SELLER, "vendeur1@nakul.test");
    await page.getByRole("link", { name: "Commandes", exact: true }).click();
    await expect(page.getByText(/1 × Canapé 3 places/)).toBeVisible();
    await page.getByRole("button", { name: "Accepter" }).click();
    await expect(page.getByRole("button", { name: /Commencer la préparation/ })).toBeVisible();
    await page.getByRole("link", { name: "Finances", exact: true }).click();
    await expect(page.getByText("Source", { exact: false }).or(page.getByText(/registre comptable/))).toBeVisible();
  });

  test("un autre vendeur ne voit pas la commande et ne peut pas agir dessus", async ({ page }) => {
    await login(page, SELLER, "vendeur2@nakul.test");
    await page.getByRole("link", { name: "Commandes", exact: true }).click();
    await expect(page.getByText(/Aucune commande payée/)).toBeVisible();
    // Tentative directe contre l'API avec l'id réel du colis (récupéré côté vendeur 1).
    const owner = await page.context().browser()!.newContext();
    const op = await owner.newPage();
    await login(op, SELLER, "vendeur1@nakul.test");
    const parcels = await (await op.request.get(`${SELLER}/api/v1/seller/orders`)).json();
    const parcelId = parcels[0].id as string;
    const res = await page.request.post(`${SELLER}/api/v1/seller/orders/${parcelId}/accept`, { data: {} });
    expect(res.status()).toBe(404);
    await owner.close();
  });

  test("un vendeur dont la boutique n'est pas validée est bloqué avec un message clair", async ({ page }) => {
    await login(page, SELLER, "vendeur3@nakul.test");
    await expect(page.getByText(/en attente de validation/i).first()).toBeVisible();
    await page.getByRole("link", { name: "Produits", exact: true }).click();
    await expect(page.getByText(/après validation de votre boutique/i)).toBeVisible();
  });

  test("un acheteur ne peut pas ouvrir la commande d'un autre", async ({ page }) => {
    await page.goto(`${STORE}/inscription`);
    await page.getByLabel("Nom complet").fill("Autre Client");
    await page.getByLabel("Adresse e-mail").fill(`autre${Date.now()}@test.sn`);
    await page.getByLabel("Mot de passe").fill("motdepasse-solide");
    await page.getByRole("button", { name: "Créer mon compte" }).click();
    await expect(page).not.toHaveURL(/inscription/);
    await page.goto(`${STORE}/commandes/${orderId}`);
    await expect(page.getByText(/Commande introuvable/)).toBeVisible();
  });

  test("l'admin modère un produit, il devient visible au catalogue", async ({ page }) => {
    await page.goto(`${STORE}/recherche?q=Bureau`);
    await expect(page.getByText("Aucun produit trouvé")).toBeVisible();
    await login(page, ADMIN, "admin@nakul.test");
    await page.getByRole("link", { name: "Modération" }).click();
    await expect(page.getByText(/Bureau \(en attente de modération\)/)).toBeVisible();
    await page.getByRole("button", { name: "Approuver" }).click();
    await expect(page.getByText("Rien à modérer")).toBeVisible();
    // Le cache du storefront est invalidé par le webhook de l'API (quelques secondes) : on recharge jusqu'à voir le produit.
    await expect.poll(async () => {
      await page.goto(`${STORE}/recherche?q=Bureau`);
      return page.getByRole("link", { name: /Bureau/ }).count();
    }, { timeout: 20_000, intervals: [1000] }).toBeGreaterThan(0);
  });

  test("l'admin valide la boutique en attente ; le vendeur y accède alors", async ({ page }) => {
    await login(page, ADMIN, "admin@nakul.test");
    await page.getByRole("link", { name: "Boutiques" }).click();
    await page.getByRole("listitem").filter({ hasText: "Boutique Nouvelle" }).getByRole("button", { name: "Valider" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Boutique Nouvelle" }).getByText("Validée")).toBeVisible();
    await login(page, SELLER, "vendeur3@nakul.test");
    await page.getByRole("link", { name: "Produits", exact: true }).click();
    await expect(page.getByText("Aucun produit")).toBeVisible();
  });
});
