import { expect, test } from "@playwright/test";

// Ces vérifications lisent le HTML BRUT renvoyé par le serveur (sans exécuter de JavaScript), comme le fait un robot.
const STORE = "http://localhost:5173";
const API = "http://localhost:3100";

const meta = (html: string, attr: "name" | "property", key: string) =>
  new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, "i").exec(html)?.[1] ?? new RegExp(`<meta[^>]*content="([^"]*)"[^>]*${attr}="${key}"`, "i").exec(html)?.[1];
const canonical = (html: string) => /<link[^>]*rel="canonical"[^>]*href="([^"]*)"/i.exec(html)?.[1];
const title = (html: string) => /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
const jsonLd = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!.replace(/\\u003c/g, "<").replace(/\\u003e/g, ">").replace(/\\u0026/g, "&")));

test.describe("SEO : HTML initial, métadonnées, indexation", () => {
  let product: { id: string; slug: string; title: string; priceMinor: number; available: number };

  test.beforeAll(async ({ request }) => {
    const r = await (await request.get(`${API}/api/v1/products?search=Canap`)).json();
    product = r.items[0];
  });

  test("page produit : contenu utile, titre, canonique, Open Graph et JSON-LD cohérents avec l'API", async ({ request }) => {
    const res = await request.get(`${STORE}/produits/${product.slug}`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain(product.title); // contenu présent SANS JavaScript
    expect(title(html)).toMatch(/^Prix .*FCFA/);
    expect(title(html)).toContain(product.title);
    expect(canonical(html)).toBe(`${STORE}/produits/${product.slug}`);
    expect(meta(html, "property", "og:title")).toContain(product.title);
    expect(meta(html, "property", "og:image")).toMatch(/opengraph-image/);
    expect(meta(html, "property", "og:image:alt")).toBe(product.title);
    expect(meta(html, "name", "robots") ?? "index").not.toContain("noindex");
    const ld = jsonLd(html);
    const p = ld.find((x) => x["@type"] === "Product");
    expect(p.name).toBe(product.title);
    expect(p.offers.price).toBe(String(product.priceMinor));
    expect(p.offers.priceCurrency).toBe("XOF");
    expect(p.offers.availability).toBe("https://schema.org/InStock");
    expect(p.aggregateRating).toBeUndefined(); // jamais de note inventée
    expect(p.review).toBeUndefined();
    const bc = ld.find((x) => x["@type"] === "BreadcrumbList");
    expect(bc.itemListElement.map((i: { name: string }) => i.name)).toEqual(["Accueil", "Catégories", "Maison et ameublement", "Salon", product.title]);
    expect(ld.some((x) => x["@type"] === "Organization")).toBe(true);
    expect(ld.some((x) => x["@type"] === "WebSite")).toBe(true);
  });

  test("image Open Graph générée", async ({ request }) => {
    const res = await request.get(`${STORE}/produits/${product.slug}/opengraph-image`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/png");
  });

  test("produit inexistant ou non publié : vrai 404 et noindex", async ({ request }) => {
    for (const slug of ["n-existe-pas", "bureau-en-attente-de-moderation"]) {
      const res = await request.get(`${STORE}/produits/${slug}`);
      expect(res.status()).toBe(404);
      expect(meta(await res.text(), "name", "robots")).toContain("noindex");
    }
  });

  test("anciennes URL : redirections permanentes vers les nouvelles", async ({ request }) => {
    const byId = await request.get(`${STORE}/produits/${product.id}`, { maxRedirects: 0 });
    expect([301, 308]).toContain(byId.status());
    expect(byId.headers()["location"]).toContain(`/produits/${product.slug}`);
    const search = await request.get(`${STORE}/produits?search=lit`, { maxRedirects: 0 });
    expect(search.status()).toBe(308);
    expect(search.headers()["location"]).toBe("/recherche?q=lit");
    const cat = await request.get(`${STORE}/produits?category=Salon`, { maxRedirects: 0 });
    expect(cat.headers()["location"]).toBe("/categories/Salon");
    const upper = await request.get(`${STORE}/categories/Salon`, { maxRedirects: 0 });
    expect([307, 308]).toContain(upper.status());
    expect(upper.headers()["location"]).toContain("/categories/salon");
  });

  test("catégorie : canonique, tri non indexé, pagination auto-canonique, catégorie inconnue en 404", async ({ request }) => {
    const base = await (await request.get(`${STORE}/categories/salon`)).text();
    expect(canonical(base)).toBe(`${STORE}/categories/salon`);
    expect(meta(base, "name", "robots") ?? "index").not.toContain("noindex");
    expect(title(base)).toContain("Salon");
    expect(base).toContain(product.title);
    expect(jsonLd(base).some((x) => x["@type"] === "BreadcrumbList")).toBe(true);

    const sorted = await (await request.get(`${STORE}/categories/salon?sort=price_asc`)).text();
    expect(meta(sorted, "name", "robots")).toContain("noindex");
    expect(canonical(sorted)).toBe(`${STORE}/categories/salon`);

    expect((await request.get(`${STORE}/categories/salon?page=9`)).status()).toBe(404);
    expect((await request.get(`${STORE}/categories/inconnue`)).status()).toBe(404);
  });

  test("recherche interne, panier, compte, paiement : noindex ; pages légales provisoires : noindex", async ({ request }) => {
    for (const path of ["/recherche?q=lit", "/panier", "/connexion", "/commande", "/commandes", "/cgv", "/mentions-legales", "/confidentialite"]) {
      const res = await request.get(`${STORE}${path}`);
      expect(res.status(), path).toBe(200);
      expect(meta(await res.text(), "name", "robots"), path).toContain("noindex");
    }
  });

  test("robots.txt : bloque le privé, laisse le rendu (/_next) et annonce le sitemap", async ({ request }) => {
    const txt = await (await request.get(`${STORE}/robots.txt`)).text();
    for (const p of ["/panier", "/commande", "/commandes", "/connexion", "/api/"]) expect(txt).toContain(`Disallow: ${p}`);
    expect(txt).not.toMatch(/Disallow: \/_next/);
    expect(txt).toContain(`Sitemap: ${STORE}/sitemap.xml`);
  });

  test("sitemap : URL canoniques publiques uniquement, produits réels, sans pages privées ni produits cachés", async ({ request }) => {
    const res = await request.get(`${STORE}/sitemap.xml`);
    expect(res.status()).toBe(200);
    const xml = await res.text();
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
    expect(locs).toContain(`${STORE}/`);
    expect(locs).toContain(`${STORE}/categories/salon`);
    expect(locs).toContain(`${STORE}/produits/${product.slug}`);
    expect(locs).toContain(`${STORE}/vendeurs/maison-teranga-demo`);
    expect(locs).toContain(`${STORE}/guides/comment-choisir-un-canape`);
    expect(xml).toMatch(new RegExp(`${product.slug}</loc>\\s*<lastmod>`)); // lastmod issu de la date de modification réelle
    for (const bad of ["/panier", "/commande", "/connexion", "/recherche", "/cgv", "/mentions-legales", "bureau", "boutique-nouvelle", "?sort="]) {
      expect(locs.some((l) => l.includes(bad)), bad).toBe(false);
    }
    // chaque URL du sitemap répond 200
    for (const l of locs.filter((x) => /\/(produits|categories|vendeurs|guides)\//.test(x)).slice(0, 12)) {
      expect((await request.get(l.replace(/^https?:\/\/[^/]+/, STORE))).status(), l).toBe(200);
    }
  });

  test("webhook de revalidation : refusé sans le bon secret", async ({ request }) => {
    expect((await request.post(`${STORE}/api/revalidate`, { headers: { "x-revalidate-secret": "mauvais" } })).status()).toBe(403);
    expect((await request.post(`${STORE}/api/revalidate`)).status()).toBe(403);
  });

  test("guide : article, JSON-LD Article, liens vers des catégories existantes", async ({ request }) => {
    const html = await (await request.get(`${STORE}/guides/comment-choisir-un-canape`)).text();
    expect(jsonLd(html).some((x) => x["@type"] === "Article" && x.datePublished === "2026-10-12")).toBe(true);
    expect(html).toContain('href="/categories/salon"');
  });

  test("page d'accueil : titre et description propres, aucun faux avis", async ({ request }) => {
    const html = await (await request.get(`${STORE}/`)).text();
    expect(title(html)).toContain("La marketplace au Sénégal");
    expect(meta(html, "name", "description")!.length).toBeGreaterThan(60);
    expect(meta(html, "property", "og:image")).toMatch(/opengraph-image/);
    expect(html).not.toMatch(/aggregateRating|"review"/);
  });
});
