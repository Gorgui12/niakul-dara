import type { CountryConfig } from "./types.js";

/**
 * Configuration du Sénégal. Décisions du fondateur :
 * - prestataire de paiement : UnitechPay (Wave + Orange Money), en remplacement de PayDunya (reporté v2) ;
 * - ÑAKUL DARA détient elle-même les fonds des clients (revue juridique encore EN ATTENTE) ;
 * - livraison du dernier kilomètre : application livreur interne `@nakul/delivery` au lancement ;
 *   l'automatisation La Poste Sénégal est reportée à une version ultérieure.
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
    { id: "mobile_money_wave", providerId: "unitechpay", enabled: true },
    { id: "mobile_money_orange", providerId: "unitechpay", enabled: true },
  ],
  carriers: [
    {
      id: "la_poste_sn",
      name: "La Poste Sénégal",
      // Intégration API reportée : la livraison passe par l'application livreur interne au lancement.
      enabled: false,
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
