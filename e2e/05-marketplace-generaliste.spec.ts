import { expect, test } from "@playwright/test";

// Positionnement généraliste : on vérifie le HTML BRUT (comme un robot) et les parcours réels contre le jeu de démonstration multi-catégories.
const STORE = "http://localhost:5173";
const SELLER = "http://localhost:5174";
const API = "http://localhost:3100";
const PW = "dev-password-123";
const jsonLd = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!.replace(/\\u003c/g, "<").replace(/\\u003e/g, ">").replace(/\\u0026/g, "&")));
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

test.describe("marketplace généraliste : accueil, catégories, fiches", () => {
  test("l'accueil se présente comme une marketplace généraliste, sans JavaScript", async ({ request }) => {
    const html = await (await request.get(STORE)).text();
    expect(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]).toContain("marketplace");
    const t = text(html);
    expect(t).not.toMatch(/équipez votre intérieur|meubles et équipement|aménagement/i);
    expect(html).toContain('role="search"'); // recherche centrale
    for (const family of ["Téléphones et électronique", "Informatique et accessoires", "Mode et vêtements", "Beauté et soins personnels", "Maison et ameublement", "Électroménager", "Sports et loisirs", "Alimentation et produits du quotidien"]) expect(t, family).toContain(family);
    // les liens de catégories sont des URL de catégories principales
    expect(html).toContain('href="/categories/telephones-electronique"');
    expect(html).toContain('href="/categories/mode"');
  });

  test("le catalogue n'est pas dominé par une famille : au moins 8 familles, aucune au-delà de 40 % des produits", async ({ request }) => {
    const cats = (await (await request.get(`${API}/api/v1/categories`)).json()) as Array<{ slug: string; count: number; parentId: string | null }>;
    const roots = cats.filter((c) => c.parentId === null);
    expect(roots.length).toBeGreaterThanOrEqual(8);
    const total = roots.reduce((n, c) => n + c.count, 0);
    for (const c of roots) expect(c.count / total, c.slug).toBeLessThanOrEqual(0.4);
  });

  test("catégorie principale : sous-catégories et filtres propres à la famille ; pas de filtre d'une autre famille", async ({ page }) => {
    await page.goto(`${STORE}/categories/telephones-electronique`);
    await expect(page.getByRole("heading", { level: 1, name: "Téléphones et électronique" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Sous-catégories" }).getByRole("link", { name: /Smartphones/ })).toBeVisible();
    const filters = page.getByRole("complementary", { name: "Filtres" });
    await expect(filters.getByLabel("Stockage")).toBeVisible();
    await expect(filters.getByLabel("Marque")).toBeVisible();
    await expect(filters.getByLabel("Taille")).toHaveCount(0); // filtre de vêtements
    await page.goto(`${STORE}/categories/mode`);
    await expect(page.getByRole("complementary", { name: "Filtres" }).getByLabel("Taille")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Filtres" }).getByLabel("Stockage")).toHaveCount(0);
  });

  test("filtre d'attribut : le résultat suit, l'URL le garde, la variante filtrée n'est pas indexée", async ({ page, request }) => {
    await page.goto(`${STORE}/categories/telephones-electronique`);
    const before = await page.getByTestId("result-count").innerText();
    const aside = page.getByRole("complementary", { name: "Filtres" });
    await aside.getByLabel("Stockage").selectOption("128 Go");
    await aside.getByRole("button", { name: "Appliquer" }).click();
    await expect(page).toHaveURL(/attr\.storage=128(\+|%20)Go/);
    await expect(page.getByTestId("result-count")).toHaveText(/^1 produit/);
    expect(before).not.toBe("1 produit");
    await expect(page.getByRole("link", { name: /Smartphone 128 Go/ }).first()).toBeVisible();
    const html = await (await request.get(`${STORE}/categories/telephones-electronique?attr.storage=128%20Go`)).text();
    expect(html).toMatch(/<meta[^>]*name="robots"[^>]*content="noindex/i);
    // retirer le filtre depuis la pastille
    await page.getByRole("link", { name: /Retirer le filtre : Stockage/ }).click();
    await expect(page).not.toHaveURL(/attr\./);
  });

  test("recherche transverse : marque, mot de catégorie et accents", async ({ page }) => {
    for (const [q, expected] of [["sahel", "Smartphone 128 Go"], ["robe", "Robe en wax"], ["electromenager", "Réfrigérateur 2 portes"], ["karité", "Beurre de karité 250 ml"]] as const) {
      await page.goto(`${STORE}/recherche?q=${encodeURIComponent(q)}`);
      await expect(page.getByRole("link", { name: new RegExp(expected) }).first(), q).toBeVisible();
    }
  });

  test("fiche téléphone : caractéristiques de sa famille, aucune dimension ni conseil de pièce ; fiche meuble : dimensions et guide", async ({ page, request }) => {
    await page.goto(`${STORE}/produits/smartphone-128-go`);
    const carac = page.getByRole("region", { name: "Caractéristiques" });
    await expect(carac.getByText("Stockage")).toBeVisible();
    await expect(carac.getByText("128 Go")).toBeVisible();
    await expect(carac.getByText("Marque")).toBeVisible();
    await expect(carac.getByText("Longueur")).toHaveCount(0);
    await expect(page.getByText(/guide de mesure|Mesurez votre pièce/)).toHaveCount(0);
    const ld = jsonLd(await (await request.get(`${STORE}/produits/smartphone-128-go`)).text()).find((x) => x["@type"] === "Product");
    expect(ld.brand).toEqual({ "@type": "Brand", name: "Sahel Mobile" });
    expect(ld.additionalProperty.map((p: { name: string }) => p.name)).toContain("Stockage");
    expect(ld.offers.itemCondition).toBe("https://schema.org/NewCondition");
    await page.goto(`${STORE}/produits/canape-3-places`);
    await expect(page.getByRole("region", { name: "Caractéristiques" }).getByText("Longueur")).toBeVisible();
    await expect(page.getByRole("link", { name: "guide de mesure" })).toBeVisible();
    // état « reconditionné » publié tel quel, jamais « neuf » par défaut
    const refurb = jsonLd(await (await request.get(`${STORE}/produits/smartphone-reconditionne-64-go`)).text()).find((x) => x["@type"] === "Product");
    expect(refurb.offers.itemCondition).toBe("https://schema.org/RefurbishedCondition");
    const plain = jsonLd(await (await request.get(`${STORE}/produits/roman-en-francais`)).text()).find((x) => x["@type"] === "Product");
    expect(plain.offers.itemCondition).toBeUndefined();
  });

  test("fil d'Ariane à deux niveaux et sitemap des catégories principales et sous-catégories", async ({ request }) => {
    const html = await (await request.get(`${STORE}/produits/smartphone-128-go`)).text();
    const bc = jsonLd(html).find((x) => x["@type"] === "BreadcrumbList");
    expect(bc.itemListElement.map((i: { name: string }) => i.name)).toEqual(["Accueil", "Catégories", "Téléphones et électronique", "Smartphones", "Smartphone 128 Go"]);
    const sm = await (await request.get(`${STORE}/sitemap.xml`)).text();
    expect(sm).toContain(`${STORE}/categories/telephones-electronique`);
    expect(sm).toContain(`${STORE}/categories/smartphones`);
  });
});

test.describe("espace vendeur : formulaire adapté à la catégorie", () => {
  test("les caractéristiques et les dimensions dépendent de la catégorie choisie", async ({ page, playwright }) => {
    const ctx = await playwright.request.newContext({ baseURL: API });
    let r = await ctx.post("/api/v1/auth/login", { data: { email: "vendeur4@nakul.test", password: PW } });
    for (let i = 0; i < 8 && r.status() === 429; i++) { await new Promise((res) => setTimeout(res, 5000)); r = await ctx.post("/api/v1/auth/login", { data: { email: "vendeur4@nakul.test", password: PW } }); }
    expect(r.ok()).toBe(true);
    await page.context().addCookies((await ctx.storageState()).cookies);
    await page.goto(`${SELLER}/produits/nouveau`);
    const cat = page.getByLabel("Catégorie");
    await expect(page.getByRole("option", { name: /Smartphones/ })).toBeAttached();
    await cat.selectOption("smartphones");
    await expect(page.getByLabel(/Stockage/)).toBeVisible();
    await expect(page.getByLabel("Longueur")).toHaveCount(0);
    await cat.selectOption("salon");
    await expect(page.getByLabel("Longueur")).toBeVisible();
    await expect(page.getByLabel(/Stockage/)).toHaveCount(0);
    await cat.selectOption("alimentation");
    await expect(page.getByLabel(/Poids net/)).toBeVisible();
    await expect(page.getByLabel("Longueur")).toHaveCount(0);
  });
});
