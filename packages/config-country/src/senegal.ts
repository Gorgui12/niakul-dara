import type { CountryConfig } from "./types.js";

/**
 * Configuration du Sénégal. Décisions du fondateur au 10 oct. 2026 :
 * - prestataire de paiement : PayDunya (intégration non active : pas encore de clés sandbox/contrat) ;
 * - ÑAKUL DARA détient elle-même les fonds des clients (revue juridique encore EN ATTENTE) ;
 * - transporteur : La Poste Sénégal, suivi entièrement automatisé par API, pas de paiement à la livraison au lancement.
 * Les autres valeurs (SLA, commission, délais) sont des HYPOTHÈSES à valider.
 */
export const senegal: CountryConfig = {
  country: "SN",
  name: "Sénégal",
  currency: { code: "XOF", minorUnitDecimals: 0 },
  languages: ["fr"],
  defaultLanguage: "fr",
  timezone: "Africa/Dakar",
  lengthUnit: "cm",
  defaultCommissionBps: 1000,
  fundsHolding: { model: "PLATFORM_HOLDS_FUNDS", legalReview: "PENDING" },
  paymentMethods: [
    { id: "mobile_money_wave", providerId: "paydunya", enabled: false },
    { id: "mobile_money_orange", providerId: "paydunya", enabled: false },
    { id: "card", providerId: "paydunya", enabled: false },
  ],
  carriers: [
    {
      id: "la_poste_sn",
      name: "La Poste Sénégal",
      enabled: true,
      capabilities: {
        trackingApi: "available",
        // Non précisé par La Poste à ce jour : à confirmer (détermine la preuve de livraison exigée).
        proofOfDelivery: "unknown",
        cashOnDelivery: "unavailable",
        nationwide: true,
      },
    },
  ],
  returnPolicy: { withdrawalWindowHours: 72, returnRequestWindowDays: 7 },
  sla: {
    sellerAcceptanceHours: 12,
    sellerPreparationHours: 24,
    unpaidOrderExpiryMinutes: 15,
    maxDeliveryAttempts: 2,
  },
};
