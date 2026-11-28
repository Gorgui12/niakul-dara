/// <reference types="vitest" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env["VITE_API_URL"] ?? "http://localhost:3000";

// Application livreur (mobile-first). L'API est proxifiée sous le même domaine que l'app : le cookie reste « first-party ».
export default defineConfig({
  plugins: [react()],
  server: { port: 5176, strictPort: true, proxy: { "/api": api, "/ops": api, "/dev": api } },
  preview: { port: 5176, strictPort: true, proxy: { "/api": api, "/ops": api, "/dev": api } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], css: false },
});
