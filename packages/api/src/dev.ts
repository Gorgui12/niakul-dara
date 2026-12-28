import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { signToken } from "./auth.js";
import { main } from "./main.js";

/**
 * Lancement local : génère des secrets aléatoires s'ils ne sont pas fournis, démarre le serveur avec les FAUX
 * prestataires, et affiche des jetons de test (valables 8 h) pour les trois rôles. Jamais pour la production.
 */
// Chargement local optionnel : les variables déjà présentes dans l'environnement gardent la priorité.
if (existsSync(".env")) process.loadEnvFile(".env");
const rnd = () => randomBytes(24).toString("hex");
const env = {
  DEV_MODE: "1",
  TOKEN_SECRET: process.env["TOKEN_SECRET"] ?? rnd(),
  PSP_WEBHOOK_SECRET: process.env["PSP_WEBHOOK_SECRET"] ?? rnd(),
  CARRIER_WEBHOOK_SECRET: process.env["CARRIER_WEBHOOK_SECRET"] ?? rnd(),
  PORT: process.env["PORT"] ?? "3000",
  NODE_ENV: "development",
  ...(process.env["PERSISTENCE"] ? { PERSISTENCE: process.env["PERSISTENCE"] } : {}),
  ...(process.env["DATABASE_URL"] ? { DATABASE_URL: process.env["DATABASE_URL"] } : {}),
  ...(process.env["DATABASE_POOL_MAX"] ? { DATABASE_POOL_MAX: process.env["DATABASE_POOL_MAX"] } : {}),
  ...(process.env["PAYMENT_PROVIDER"] ? { PAYMENT_PROVIDER: process.env["PAYMENT_PROVIDER"] } : {}),
  ...(process.env["UNITECHPAY_API_KEY"] ? { UNITECHPAY_API_KEY: process.env["UNITECHPAY_API_KEY"] } : {}),
  ...(process.env["UNITECHPAY_BASE_URL"] ? { UNITECHPAY_BASE_URL: process.env["UNITECHPAY_BASE_URL"] } : {}),
  ...(process.env["UNITECHPAY_MODE"] ? { UNITECHPAY_MODE: process.env["UNITECHPAY_MODE"] } : {}),
  ...(process.env["UNITECHPAY_FEES_PAYER"] ? { UNITECHPAY_FEES_PAYER: process.env["UNITECHPAY_FEES_PAYER"] } : {}),
  ...(process.env["UNITECHPAY_WEBHOOK_URL"] ? { UNITECHPAY_WEBHOOK_URL: process.env["UNITECHPAY_WEBHOOK_URL"] } : {}),
  ...(process.env["PAYMENT_CURRENCY"] ? { PAYMENT_CURRENCY: process.env["PAYMENT_CURRENCY"] } : {}),
  ...(process.env["STOREFRONT_URL"] ? { STOREFRONT_URL: process.env["STOREFRONT_URL"] } : {}),
  ...(process.env["CLOUDINARY_CLOUD_NAME"] ? { CLOUDINARY_CLOUD_NAME: process.env["CLOUDINARY_CLOUD_NAME"] } : {}),
  ...(process.env["CLOUDINARY_API_KEY"] ? { CLOUDINARY_API_KEY: process.env["CLOUDINARY_API_KEY"] } : {}),
  ...(process.env["CLOUDINARY_API_SECRET"] ? { CLOUDINARY_API_SECRET: process.env["CLOUDINARY_API_SECRET"] } : {}),
  ...(process.env["CLOUDINARY_FOLDER"] ? { CLOUDINARY_FOLDER: process.env["CLOUDINARY_FOLDER"] } : {}),
};
await main(env);
const exp = Date.now() + 8 * 3_600_000;
for (const [id, role] of [["awa", "SUPPORT"], ["moussa", "FINANCE"], ["admin", "ADMIN"]] as const) {
  console.log(`Jeton ${role} (${id}) :\n${signToken({ id, role }, env.TOKEN_SECRET, exp)}\n`);
}

console.log(`Mode test actif : jeu d'essai FICTIF chargé, paiement simulé (/dev/*). Comptes (mot de passe : dev-password-123) :
  acheteur@nakul.test · vendeur1@nakul.test · vendeur2@nakul.test · vendeur3@nakul.test (boutique en attente) · admin@nakul.test`);
