import { defineConfig } from "@playwright/test";

const API = "http://localhost:3100";
const REVALIDATE_SECRET = "e2e-revalidate-secret-0004";
const secrets = {
  REVALIDATE_SECRET,
  REVALIDATE_URL: "http://localhost:5173/api/revalidate",
  TOKEN_SECRET: "e2e-token-secret-e2e-token-secret-0001",
  PSP_WEBHOOK_SECRET: "e2e-psp-secret-0002",
  CARRIER_WEBHOOK_SECRET: "e2e-carrier-secret-0003",
  DEV_MODE: "1",
  PORT: "3100",
  NODE_ENV: "development",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    trace: "retain-on-failure",
    // Dans cet environnement Chromium est préinstallé ; ailleurs, `pnpm exec playwright install chromium` suffit.
    launchOptions: process.env["PLAYWRIGHT_CHROMIUM_PATH"] ? { executablePath: process.env["PLAYWRIGHT_CHROMIUM_PATH"] } : {},
  },
  webServer: [
    { command: "pnpm exec tsx packages/api/src/serve.ts", url: `${API}/health`, env: secrets, reuseExistingServer: false, timeout: 60_000 },
    // Storefront : build de PRODUCTION puis `next start` (le rendu testé est celui qui sera déployé).
    { command: "pnpm --filter @nakul/storefront build && pnpm --filter @nakul/storefront start", url: "http://localhost:5173", env: { API_URL: API, REVALIDATE_SECRET, NEXT_PUBLIC_SITE_URL: "http://localhost:5173", NODE_ENV: "production" }, reuseExistingServer: false, timeout: 240_000 },
    { command: "pnpm --filter @nakul/seller dev", url: "http://localhost:5174", env: { VITE_API_URL: API }, reuseExistingServer: false },
    { command: "pnpm --filter @nakul/admin dev", url: "http://localhost:5175", env: { VITE_API_URL: API }, reuseExistingServer: false },
    { command: "pnpm --filter @nakul/driver dev", url: "http://localhost:5176", env: { VITE_API_URL: API }, reuseExistingServer: false },
  ],
});
