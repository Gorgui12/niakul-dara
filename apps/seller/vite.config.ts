/// <reference types="vitest" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env["VITE_API_URL"] ?? "http://localhost:3000";

// L'API est servie sous le même domaine que l'application (proxy) : le cookie de session reste « first-party ».
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy: { "/api": api, "/ops": api, "/dev": api } },
  preview: { port: 5174, strictPort: true, proxy: { "/api": api, "/ops": api, "/dev": api } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], css: false },
});
