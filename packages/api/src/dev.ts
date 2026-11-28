import { randomBytes } from "node:crypto";
import { signToken } from "./auth.js";
import { main } from "./main.js";

/**
 * Lancement local : génère des secrets aléatoires s'ils ne sont pas fournis, démarre le serveur avec les FAUX
 * prestataires, et affiche des jetons de test (valables 8 h) pour les trois rôles. Jamais pour la production.
 */
const rnd = () => randomBytes(24).toString("hex");
const env = {
  DEV_MODE: "1",
  TOKEN_SECRET: process.env["TOKEN_SECRET"] ?? rnd(),
  PSP_WEBHOOK_SECRET: process.env["PSP_WEBHOOK_SECRET"] ?? rnd(),
  CARRIER_WEBHOOK_SECRET: process.env["CARRIER_WEBHOOK_SECRET"] ?? rnd(),
  PORT: process.env["PORT"] ?? "3000",
  NODE_ENV: "development",
};
await main(env);
const exp = Date.now() + 8 * 3_600_000;
for (const [id, role] of [["awa", "SUPPORT"], ["moussa", "FINANCE"], ["admin", "ADMIN"]] as const) {
  console.log(`Jeton ${role} (${id}) :\n${signToken({ id, role }, env.TOKEN_SECRET, exp)}\n`);
}

console.log(`Mode test actif : jeu d'essai FICTIF chargé, paiement simulé (/dev/*). Comptes (mot de passe : dev-password-123) :
  acheteur@nakul.test · vendeur1@nakul.test · vendeur2@nakul.test · vendeur3@nakul.test (boutique en attente) · admin@nakul.test`);
