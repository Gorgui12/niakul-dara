import { UNITECHPAY_DEFAULT_BASE_URL, type UnitechPayFeesPayer, type UnitechPayMode } from "@nakul/payments";
import { cloudinaryConfigFromEnv, type CloudinaryConfig } from "./images-config.js";

export type PaymentProviderKind = "fake" | "unitechpay";

/** Stockage de la persistance : mémoire (dev/tests) ou PostgreSQL (production). */
export type PersistenceKind = "memory" | "postgres";

export interface UnitechPayConfig {
  apiKey: string;
  baseUrl: string;
  /** Devise utilisée par l'agrégateur (Sénégal : XOF). */
  currency: string;
  mode: UnitechPayMode;
  feesPayer: UnitechPayFeesPayer;
  /** URL HTTPS publique du webhook à enregistrer auprès d'UnitechPay (null : non configuré automatiquement). */
  webhookUrl: string | null;
}

export interface ServerConfig {
  port: number;
  production: boolean;
  tokenSecret: string;
  pspWebhookSecret: string;
  carrierWebhookSecret: string;
  /** Origines front autorisées (CORS_ORIGINS, séparées par des virgules). */
  allowedOrigins: string[];
  /** Jeu d'essai fictif + mode test de paiement (DEV_MODE=1). Jamais en production. */
  devMode: boolean;
  /** Webhook interne pour invalider le cache du storefront (optionnel). */
  revalidate: { url: string; secret: string } | null;
  /** Prestataire de paiement actif : faux (dev) ou UnitechPay (Wave/Orange Money). */
  paymentProvider: PaymentProviderKind;
  /** Config UnitechPay (null si le prestataire factice est actif). */
  unitechPay: UnitechPayConfig | null;
  /** URL publique de la boutique, utilisée pour ramener l'acheteur après paiement. */
  storefrontUrl: string;
  /** Persistance active. En production, viser `postgres` (Neon) plutôt que la mémoire. */
  persistence: PersistenceKind;
  /** Chaîne PostgreSQL (obligatoire si `PERSISTENCE=postgres`). */
  databaseUrl: string | null;
  /** Taille maximale du pool PostgreSQL par instance (DATABASE_POOL_MAX). */
  databasePoolMax: number;
  /** Stockage images produit (Cloudinary). Null = upload désactivé. */
  cloudinary: CloudinaryConfig | null;
}

/**
 * Lit la configuration depuis l'environnement et échoue vite si elle est incomplète ou faible.
 * Les messages d'erreur citent les NOMS des variables, jamais leurs valeurs.
 */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const problems: string[] = [];
  const need = (name: string, minLen = 1): string => {
    const v = env[name];
    if (!v || v.length < minLen) problems.push(minLen > 1 ? `${name} (au moins ${minLen} caractères)` : name);
    return v ?? "";
  };
  const tokenSecret = need("TOKEN_SECRET", 32);
  const pspWebhookSecret = need("PSP_WEBHOOK_SECRET", 16);
  const carrierWebhookSecret = need("CARRIER_WEBHOOK_SECRET", 16);
  const portRaw = env["PORT"] ?? "3000";
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push("PORT (entier entre 0 et 65535)");
  const secrets = [tokenSecret, pspWebhookSecret, carrierWebhookSecret].filter(Boolean);
  if (new Set(secrets).size !== secrets.length) problems.push("les trois secrets doivent être distincts");
  const devMode = env["DEV_MODE"] === "1";
  if (devMode && env["NODE_ENV"] === "production") problems.push("DEV_MODE=1 interdit en production");

  // Persistance : mémoire par défaut (dev/tests) ; PostgreSQL exige une URL complète.
  const persistenceRaw = (env["PERSISTENCE"] ?? "memory").trim();
  const persistence: PersistenceKind | null =
    persistenceRaw === "memory" || persistenceRaw === "postgres" ? persistenceRaw : null;
  if (!persistence) problems.push("PERSISTENCE (memory ou postgres)");
  const databaseUrl = (env["DATABASE_URL"] ?? "").trim() || null;
  if (persistence === "postgres" && !databaseUrl) problems.push("DATABASE_URL (requis si PERSISTENCE=postgres)");
  const databasePoolMax = Number(env["DATABASE_POOL_MAX"] ?? "5");
  if (!Number.isInteger(databasePoolMax) || databasePoolMax < 1 || databasePoolMax > 100) {
    problems.push("DATABASE_POOL_MAX (entier entre 1 et 100)");
  }

  // Par défaut le prestataire factice (dev) ; la production exige explicitement `unitechpay`.
  const providerRaw = (env["PAYMENT_PROVIDER"] ?? "fake").trim();
  const paymentProvider: PaymentProviderKind | null =
    providerRaw === "fake" || providerRaw === "unitechpay" ? providerRaw : null;
  if (!paymentProvider) problems.push("PAYMENT_PROVIDER (fake ou unitechpay)");
  if (env["NODE_ENV"] === "production" && paymentProvider === "fake") {
    problems.push("PAYMENT_PROVIDER=fake interdit en production (configurez unitechpay)");
  }
  // La mémoire ne survit à aucun redémarrage ni aucune seconde instance : les services porteurs d'argent
  // exigent PostgreSQL en production (même logique que le refus du prestataire factice).
  if (env["NODE_ENV"] === "production" && persistence === "memory") {
    problems.push("PERSISTENCE=memory interdit en production (configurez postgres avec DATABASE_URL)");
  }

  const storefrontUrl = (env["STOREFRONT_URL"] ?? "http://localhost:5173").trim();
  if (!/^https?:\/\//.test(storefrontUrl)) problems.push("STOREFRONT_URL (URL http(s))");

  let unitechPay: UnitechPayConfig | null = null;
  if (paymentProvider === "unitechpay") {
    const apiKey = need("UNITECHPAY_API_KEY");
    const baseUrl = (env["UNITECHPAY_BASE_URL"] ?? UNITECHPAY_DEFAULT_BASE_URL).trim();
    if (!/^https?:\/\//.test(baseUrl)) problems.push("UNITECHPAY_BASE_URL (URL http(s))");
    const currency = (env["PAYMENT_CURRENCY"] ?? "XOF").trim();
    const modeRaw = (env["UNITECHPAY_MODE"] ?? "checkout").trim();
    const mode: UnitechPayMode | null = modeRaw === "checkout" || modeRaw === "direct" ? modeRaw : null;
    if (!mode) problems.push("UNITECHPAY_MODE (checkout ou direct)");
    const feesRaw = (env["UNITECHPAY_FEES_PAYER"] ?? "merchant").trim();
    const feesPayer: UnitechPayFeesPayer | null = feesRaw === "merchant" || feesRaw === "customer" ? feesRaw : null;
    if (!feesPayer) problems.push("UNITECHPAY_FEES_PAYER (merchant ou customer)");
    const webhookUrl = (env["UNITECHPAY_WEBHOOK_URL"] ?? "").trim() || null;
    if (webhookUrl && !/^https:\/\//.test(webhookUrl)) problems.push("UNITECHPAY_WEBHOOK_URL (URL https)");
    unitechPay = { apiKey, baseUrl, currency, mode: mode ?? "checkout", feesPayer: feesPayer ?? "merchant", webhookUrl };
  }

  const allowedOrigins = (env["CORS_ORIGINS"] ?? "http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5176").split(",").map((x) => x.trim()).filter(Boolean);
  const revalidateUrl = env["REVALIDATE_URL"];
  const revalidateSecret = env["REVALIDATE_SECRET"] ?? "";
  if (revalidateUrl && revalidateSecret.length < 16) problems.push("REVALIDATE_SECRET (au moins 16 caractères si REVALIDATE_URL est défini)");
  let cloudinary: CloudinaryConfig | null = null;
  try { cloudinary = cloudinaryConfigFromEnv(env); } catch (e) { problems.push((e as Error).message.replace("Configuration invalide : ", "")); }
  if (problems.length > 0) throw new Error(`Configuration invalide : ${problems.join(", ")}`);
  return {
    port, production: env["NODE_ENV"] === "production", tokenSecret, pspWebhookSecret, carrierWebhookSecret,
    allowedOrigins, devMode, revalidate: revalidateUrl ? { url: revalidateUrl, secret: revalidateSecret } : null,
    paymentProvider: paymentProvider ?? "fake", unitechPay, storefrontUrl,
    persistence: persistence ?? "memory", databaseUrl, databasePoolMax,
    cloudinary,
  };
}