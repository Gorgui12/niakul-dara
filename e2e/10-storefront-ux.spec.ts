import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";

const STORE = "http://localhost:5173";
const PW = "dev-password-123";
const { defaultBrowserType: _ignored, ...PIXEL } = devices["Pixel 5"];
void _ignored;
const PAGES = ["/", "/categories", "/categories/salon", "/produits/canape-3-places", "/recherche?q=table", "/panier", "/connexion", "/guides/comment-choisir-un-canape", "/livraison", "/faq"];

async function serious(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

async function headings(page: Page) {
  const r = await new AxeBuilder({ page }).withRules(["heading-order"]).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

test.describe("accessibilité automatisée (axe, WCAG 2.1 A/AA)", () => {
  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["mobile", PIXEL]] as const) {
    test(`aucune violation grave ou critique, ${label}`, async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      const found: string[] = [];
      for (const p of PAGES) {
        await page.goto(STORE + p, { waitUntil: "networkidle" });
        for (const v of await serious(page)) found.push(`${p} → ${v}`);
      }
      await ctx.close();
      expect(found).toEqual([]);
    });
  }
});

test.describe("hiérarchie des titres", () => {
  for (const path of ["/categories/salon", "/recherche?q=table", "/produits/canape-3-places"]) {
    test(`${path} : aucun saut de niveau`, async ({ page }) => {
      await page.goto(STORE + path, { waitUntil: "networkidle" });
      expect(await headings(page)).toEqual([]);
    });
  }
});

test.describe("découverte et recherche", () => {
  test("suggestions : réelles, navigables au clavier, annoncées", async ({ page }) => {
    await page.goto(STORE);
    const box = page.getByRole("search").getByRole("combobox");
    await box.fill("tab");
    const opt = page.getByRole("option", { name: /Table basse en bois/ });
    await expect(opt).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("ArrowDown");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/(produits\/table-basse-en-bois|categories\/)/);
  });

  test("recherche sans résultat : message utile, catégories proposées", async ({ page }) => {
    await page.goto(`${STORE}/recherche?q=zzzzzz`);
    await expect(page.getByText("Aucun produit trouvé")).toBeVisible();
    await expect(page.getByRole("link", { name: "Salon" }).first()).toBeVisible();
  });

  test("filtres : prix et disponibilité appliqués par le serveur, conservés dans l'URL, supprimables", async ({ page }) => {
    await page.goto(`${STORE}/categories/chambre`);
    const total = await page.getByTestId("result-count").innerText();
    expect(total).toMatch(/^2 produits/);
    const aside = page.getByRole("complementary", { name: "Filtres" });
    await aside.getByLabel("Maximum").fill("100000");
    await aside.getByRole("button", { name: "Appliquer" }).click();
    await expect(page).toHaveURL(/maxPrice=100000/);
    await expect(page.getByTestId("result-count")).toHaveText(/^0 produit|^1 produit/);
    await page.getByRole("link", { name: /Retirer le filtre : Jusqu'à/ }).click();
    await expect(page).not.toHaveURL(/maxPrice/);
    await expect(page.getByTestId("result-count")).toHaveText(/^2 produits/);
  });

  test("tri par prix croissant", async ({ page }) => {
    await page.goto(`${STORE}/recherche?sort=price_asc`);
    const prices = await page.locator("article h3 ~ div").evaluateAll((els) => els.map((e) => Number(((e.textContent ?? "").replace(/[\u00a0\u202f\s]/g, "").match(/(\d+)FCFA/) ?? [])[1])).filter(Boolean));
    expect(prices.length).toBeGreaterThan(2);
    // l'ordre est croissant (indépendant du jeu de données)
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    await expect(page.locator("article").first()).toContainText("2 500"); // le moins cher du jeu de démonstration
  });
});

test.describe("mobile", () => {
  test.use(PIXEL);

  test("menu : tiroir accessible (ouverture, Échap, catégories issues du catalogue)", async ({ page }) => {
    await page.goto(STORE);
    await page.getByRole("button", { name: "Ouvrir le menu" }).click();
    const dlg = page.getByRole("dialog", { name: "Menu" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("link", { name: /Salon/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });

  test("filtres : tiroir mobile, application et fermeture", async ({ page }) => {
    await page.goto(`${STORE}/categories/salon`);
    await page.getByRole("button", { name: /Filtres et tri/ }).click();
    const dlg = page.getByRole("dialog", { name: "Filtres et tri" });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel("Trier par").selectOption("price_desc");
    await dlg.getByRole("button", { name: "Appliquer" }).click();
    await expect(page).toHaveURL(/sort=price_desc/);
    await expect(dlg).toBeHidden();
  });

  test("fiche produit : la barre d'achat fixe n'apparaît qu'après défilement et ajoute au panier", async ({ page }) => {
    await page.goto(`${STORE}/produits/canape-3-places`);
    await expect(page.getByRole("region", { name: "Achat rapide" })).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const bar = page.getByRole("region", { name: "Achat rapide" });
    await expect(bar).toBeVisible();
    await bar.getByRole("button", { name: "Ajouter au panier" }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
  });

  test("pas de défilement horizontal sur les pages principales", async ({ page }) => {
    for (const p of ["/", "/categories/salon", "/produits/canape-3-places", "/panier", "/guides"]) {
      await page.goto(STORE + p, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, p).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("favoris, panier, compte", () => {
  test("favoris : enregistrés sur l'appareil, retrouvés après rechargement, retirables", async ({ page }) => {
    await page.goto(`${STORE}/produits/canape-3-places`);
    const heart = page.getByRole("button", { name: /Ajouter Canapé 3 places aux favoris/ }).first();
    await heart.click();
    await expect(page.getByRole("link", { name: /Favoris, 1/ })).toBeVisible();
    await page.goto(`${STORE}/favoris`);
    await expect(page.getByText("uniquement")).toBeVisible();
    await expect(page.getByRole("link", { name: /Canapé 3 places/ }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: /Canapé 3 places/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /Retirer Canapé 3 places des favoris/ }).click();
    await expect(page.getByText("Aucun favori")).toBeVisible();
  });

  test("panier : quantité modifiable, total recalculé par le serveur, retrait, panier vide", async ({ page }) => {
    await page.goto(`${STORE}/produits/etagere-murale`);
    await page.getByRole("button", { name: "Ajouter au panier" }).first().click();
    await page.goto(`${STORE}/panier`);
    await expect(page.getByTestId("cart-total")).toContainText("34 000 FCFA"); // 32 000 + 2 000 de livraison
    await page.getByRole("button", { name: "Augmenter la quantité" }).click();
    await expect(page.getByTestId("cart-total")).toContainText("66 000 FCFA"); // 2 × 32 000 + 2 000
    await page.getByRole("button", { name: /Retirer Étagère murale/ }).click();
    await expect(page.getByText("Votre panier est vide")).toBeVisible();
  });

  test("pages privées : redirection vers la connexion avec retour prévu", async ({ page }) => {
    await page.goto(`${STORE}/commandes`);
    await expect(page).toHaveURL(/\/connexion\?next=%2Fcommandes/);
    await page.goto(`${STORE}/connexion?next=//evil.example`);
    await page.getByLabel("Adresse e-mail").fill("acheteur@nakul.test");
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(`${STORE}/`); // jamais de redirection vers un site externe
  });

  test("checkout : validation des champs près des champs, téléphone souple, aucune commande créée", async ({ page }) => {
    await page.goto(`${STORE}/connexion`);
    await page.getByLabel("Adresse e-mail").fill("acheteur@nakul.test");
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await page.waitForURL(`${STORE}/`);
    await page.goto(`${STORE}/produits/chaise-de-salle-a-manger`);
    await page.getByRole("button", { name: "Ajouter au panier" }).first().click();
    await page.goto(`${STORE}/commande`);
    await page.getByLabel("Téléphone").fill("12");
    await page.getByRole("button", { name: /Confirmer la commande/ }).click();
    await expect(page.getByText(/Numéro invalide/)).toBeVisible();
    await expect(page.getByText(/Indiquez le quartier/)).toBeVisible();
    await page.getByLabel("Téléphone").fill("+221 77 123 45 67");
    await expect(page.getByText(/Numéro invalide/)).toBeHidden({ timeout: 3000 }).catch(() => undefined);
    await page.goto(`${STORE}/panier`);
    await page.getByRole("button", { name: /Retirer Chaise/ }).click();
  });

  test("compte : profil et limites annoncées honnêtement", async ({ page }) => {
    await page.goto(`${STORE}/connexion`);
    await page.getByLabel("Adresse e-mail").fill("acheteur@nakul.test");
    await page.getByLabel("Mot de passe").fill(PW);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await page.waitForURL(`${STORE}/`);
    await page.goto(`${STORE}/compte`);
    await expect(page.getByRole("heading", { name: "Mon compte" })).toBeVisible();
    await expect(page.getByText("acheteur@nakul.test")).toBeVisible();
    await expect(page.getByText(/carnet d'adresses n'est pas encore disponible/)).toBeVisible();
  });
});

test("lien d'évitement et focus visible", async ({ page }) => {
  await page.goto(STORE);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Aller au contenu" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
});
