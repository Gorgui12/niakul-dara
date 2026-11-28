// Captures d'écran de contrôle visuel (mobile + desktop). Usage : OUT=dir node scripts/shots.mjs
import { chromium, devices } from "@playwright/test";
const S = process.env.STORE ?? "http://localhost:5173";
const OUT = process.env.OUT ?? "/tmp/shots";
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
const pages = [["home", "/"], ["cat", "/categories/salon"], ["produit", "/produits/canape-3-places"], ["recherche", "/recherche?q=table&maxPrice=300000"], ["guide", "/guides/comment-choisir-un-canape"]];
for (const [label, ctxOpts] of [["m", { ...devices["Pixel 5"] }], ["d", { viewport: { width: 1280, height: 900 } }]]) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  for (const [n, p] of pages) {
    await page.goto(S + p, { waitUntil: "networkidle" });
    await page.screenshot({ path: `${OUT}/${n}-${label}.png`, fullPage: n === "home" });
  }
  await ctx.close();
}
await browser.close();
