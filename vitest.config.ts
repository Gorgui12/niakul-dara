import { defineConfig } from "vitest/config";

// Racine : tests du cœur (Node). Les apps ont leur propre config (jsdom) ; Playwright vit dans e2e/.
export default defineConfig({
  test: { include: ["packages/**/*.test.ts"], exclude: ["**/node_modules/**", "packages/api-client/**", "packages/ui/**"] },
});
