// Mesures LABORATOIRE (Chromium local, émulation mobile, sans limitation réseau). Ce ne sont PAS des données terrain (CrUX).
// Usage : STORE=http://localhost:5173 PLAYWRIGHT_CHROMIUM_PATH=... node scripts/perf.mjs
import { chromium, devices } from "@playwright/test";

const STORE = process.env.STORE ?? "http://localhost:5173";
const API = process.env.API ?? "http://localhost:3100";
const feed = await (await fetch(`${API}/api/v1/catalog/feed`)).json();
const pages = [["Accueil", "/"], ["Catégorie", `/categories/${feed.categories[0].slug}`], ["Produit", `/produits/${feed.products[0].slug}`], ["Recherche", "/recherche?q=table"], ["Panier", "/panier"]];
const RUNS = Number(process.env.RUNS ?? 5);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
const rows = [];
for (const [name, path] of pages) {
  const m = { lcp: [], cls: [], tbt: [], js: [], html: [], inp: [] };
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ ...devices["Pixel 5"] });
    const page = await ctx.newPage();
    let js = 0;
    page.on("response", async (r) => { if (/\.js(\?|$)/.test(r.url())) { try { js += (await r.body()).length; } catch {} } });
    await page.addInitScript(() => {
      window.__m = { lcp: 0, cls: 0, tbt: 0 };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 50) window.__m.tbt += e.duration - 50; }).observe({ type: "longtask", buffered: true });
    });
    const resp = await page.goto(`${STORE}${path}`, { waitUntil: "networkidle" });
    const html = (await resp.body()).length;
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => window.__m);
    // Interaction réelle (INP approximé) : clic sur le premier lien/bouton visible du contenu
    let inp = 0;
    try {
      inp = await page.evaluate(() => new Promise((res) => {
        let worst = 0;
        new PerformanceObserver((l) => { for (const e of l.getEntries()) worst = Math.max(worst, e.duration); }).observe({ type: "event", durationThreshold: 16, buffered: true });
        const btn = document.querySelector("main button, main a");
        if (!btn) return res(0);
        btn.addEventListener("click", (e) => e.preventDefault(), { once: true });
        btn.click();
        setTimeout(() => res(worst), 300);
      }));
    } catch {}
    m.lcp.push(r.lcp); m.cls.push(r.cls); m.tbt.push(r.tbt); m.js.push(js); m.html.push(html); m.inp.push(inp);
    await ctx.close();
  }
  rows.push({ page: name, path, "LCP ms": Math.round(median(m.lcp)), CLS: +median(m.cls).toFixed(3), "TBT ms": Math.round(median(m.tbt)), "INP~ ms": Math.round(median(m.inp)), "JS ko": Math.round(median(m.js) / 1024), "HTML ko": +(median(m.html) / 1024).toFixed(1) });
}
await browser.close();
console.table(rows);
console.log(JSON.stringify({ runs: RUNS, device: "Pixel 5 (émulation)", network: "local, non limité", rows }, null, 1));
