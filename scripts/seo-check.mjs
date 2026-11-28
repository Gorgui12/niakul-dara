const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("-"));
const BASE = (target ?? process.env.SEO_BASE_URL ?? "http://localhost:5173").replace(/\/+$/, "");
const CANONICAL = (process.env.SEO_CANONICAL_HOST ?? process.env.NEXT_PUBLIC_SITE_URL ?? BASE).replace(/\/+$/, "");
const SAMPLE = Number(process.env.SEO_SAMPLE ?? "40");

const PUBLIC_PATHS = ["/", "/categories", "/guides", "/aide", "/faq", "/livraison", "/retours-remboursements", "/a-propos", "/contact"];
const PRIVATE_PATHS = ["/panier", "/connexion", "/inscription", "/commande", "/commandes", "/compte", "/favoris", "/recherche?q=seo-check", "/cgv", "/mentions-legales", "/confidentialite"];

const errors = [];
const warnings = [];
const titles = new Map();
const descriptions = new Map();

const fail = (scope, rule, detail) => errors.push(`${scope} · ${rule} · ${detail}`);
const warn = (scope, rule, detail) => warnings.push(`${scope} · ${rule} · ${detail}`);

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function attr(html, tag, attribute, key) {
  const re = new RegExp(`<${tag}[^>]*${attribute}="${key}"[^>]*>`, "i");
  const element = re.exec(html)?.[0];
  if (!element) return null;
  const value = tag === "meta" ? /content="([^"]*)"/i.exec(element)?.[1] : new RegExp(`${attribute}="([^"]*)"`, "i").exec(element)?.[1];
  return value ? decode(value) : null;
}

function visibleText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
}

async function check(path, { noindex = false } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { redirect: "manual" });
  } catch (e) {
    fail(path, "requête", e.message);
    return;
  }
  if (res.status !== 200) {
    fail(path, "statut", `HTTP ${res.status}`);
    return;
  }
  const html = await res.text();
  if (!noindex) {
    const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
    if (h1 !== 1) fail(path, "h1", `${h1} trouvé(s), 1 attendu`);
  }

  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  if (!title) fail(path, "title", "absent");
  else if (title.length > 70) warn(path, "title", `${title.length} caractères`);

  const description = attr(html, "meta", "name", "description") ?? "";
  if (!description) fail(path, "description", "absente");
  else if (description.length > 160) warn(path, "description", `${description.length} caractères`);

  const canonical = /<link[^>]*rel="canonical"[^>]*href="([^"]*)"/i.exec(html)?.[1]
    ?? /<link[^>]*href="([^"]*)"[^>]*rel="canonical"/i.exec(html)?.[1];
  if (!noindex) {
    if (!canonical) fail(path, "canonical", "absent");
    else if (!canonical.startsWith(`${CANONICAL}/`) && canonical !== CANONICAL) fail(path, "canonical", `hôte inattendu ${canonical}`);
    else if (new URL(canonical).pathname !== path.split("?")[0]) warn(path, "canonical", `pointe vers ${canonical}`);
  }

  const robots = attr(html, "meta", "name", "robots") ?? "";
  if (noindex && !/noindex/i.test(robots)) fail(path, "robots", "noindex absent");
  if (!noindex && /noindex/i.test(robots)) fail(path, "robots", "noindex sur une page publique");

  if (/name="keywords"/i.test(html)) fail(path, "keywords", "meta keywords présent");

  for (const [, raw] of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      JSON.parse(raw.trim());
    } catch (e) {
      fail(path, "json-ld", e.message);
    }
  }

  if (!noindex) {
    if (!attr(html, "meta", "property", "og:image")) fail(path, "og:image", "absente");
    if (visibleText(html).length < 500) fail(path, "contenu", "page vide au rendu serveur");
  }

  if (title) {
    if (titles.has(title)) fail(path, "title", `dupliqué avec ${titles.get(title)}`);
    else titles.set(title, path);
  }
  if (description && !noindex) {
    if (descriptions.has(description)) warn(path, "description", `dupliquée avec ${descriptions.get(description)}`);
    else descriptions.set(description, path);
  }
}

async function sitemapPaths() {
  try {
    const res = await fetch(`${BASE}/sitemap.xml`);
    if (!res.ok) return [];
    const xml = await res.text();
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((m) => new URL(decode(m[1] ?? "")).pathname)
      .filter((p, i, all) => all.indexOf(p) === i && p !== "/" && !PUBLIC_PATHS.includes(p))
      .slice(0, SAMPLE);
  } catch {
    return [];
  }
}

const discovered = await sitemapPaths();
for (const path of PUBLIC_PATHS) await check(path);
for (const path of discovered) await check(path);
for (const path of PRIVATE_PATHS) await check(path, { noindex: true });

const absent = await fetch(`${BASE}/produits/__seo_check_absent__`, { redirect: "manual" });
const absentHtml = await absent.text();
if (absent.status !== 404 || !/noindex/i.test(attr(absentHtml, "meta", "name", "robots") ?? "")) fail("/produits/__seo_check_absent__", "404", `statut ${absent.status}, attendu 404 noindex`);

console.log(`${PUBLIC_PATHS.length + discovered.length + PRIVATE_PATHS.length} pages contrôlées (${discovered.length} depuis le sitemap), ${errors.length} erreur(s), ${warnings.length} avertissement(s)`);
for (const w of warnings) console.log(`AVERTISSEMENT ${w}`);
for (const e of errors) console.error(`ERREUR ${e}`);
if (errors.length) process.exitCode = 1;
