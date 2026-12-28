/** Configuration d'un pays. Le cœur de la plateforme ne contient AUCUN code spécifique à un pays (CORE ≠ COUNTRY). */

export type CountryCode = string; // ISO 3166-1 alpha-2, ex. "SN"
export type CurrencyCode = string; // ISO 4217, ex. "XOF"

export interface CurrencyConfig {
  code: CurrencyCode;
  /** Nombre de décimales de l'unité mineure (XOF = 0). Les montants sont stockés en entiers de l'unité mineure. */
  minorUnitDecimals: number;
}

export interface PaymentMethodConfig {
  /** Identifiant interne du moyen de paiement. */
  id: string;
  /** Identifiant du prestataire (PSP) à utiliser — résolu par l'abstraction de paiement. */
  providerId: string;
  enabled: boolean;
}

export interface CarrierConfig {
  id: string;
  name: string;
  enabled: boolean;
  /** Capacités déclarées. À confirmer avec le transporteur avant intégration. */
  capabilities: {
    trackingApi: "unknown" | "available" | "unavailable";
    proofOfDelivery: "unknown" | "available" | "unavailable";
    cashOnDelivery: "unknown" | "available" | "unavailable";
    nationwide: boolean;
  };
}

export interface ReturnPolicyConfig {
  /** Délai de rétractation en heures avant libération des fonds au vendeur. */
  withdrawalWindowHours: number;
  /** Délai maximal pour demander un retour, en jours. */
  returnRequestWindowDays: number;
}

export interface SlaConfig {
  /** Délai de réponse du vendeur pour accepter une commande payée, en heures. */
  sellerAcceptanceHours: number;
  /** Délai pour préparer une commande acceptée, en heures. */
  sellerPreparationHours: number;
  /** Durée de validité d'une commande non payée, en minutes. */
  unpaidOrderExpiryMinutes: number;
  /** Tentatives de livraison avant retour au vendeur. */
  maxDeliveryAttempts: number;
}

/** Qui détient les fonds des clients entre l'encaissement et le reversement au vendeur. */
export interface FundsHoldingConfig {
  model: "PLATFORM_HOLDS_FUNDS" | "PSP_HOLDS_FUNDS";
  /**
   * Revue juridique du modèle (agrément, réglementation locale des services de paiement/monnaie électronique).
   * Tant que ce n'est pas "CLEARED", les retraits vendeurs restent manuels et encadrés.
   */
  legalReview: "PENDING" | "CLEARED";
}

export type CoverageScopeKind = "REGION" | "COUNTRY" | "SUBREGION" | "CONTINENT" | "WORLD";

export interface CoverageScope {
  id: string;
  name: string;
  kind: CoverageScopeKind;
}

export interface CoverageConfig {
  country: CountryCode;
  launch: CoverageScope;
  roadmap: readonly CoverageScope[];
}

export interface CountryConfig {
  country: CountryCode;
  name: string;
  coverage: CoverageConfig;
  currency: CurrencyConfig;
  languages: readonly string[];
  defaultLanguage: string;
  timezone: string;
  /** Système d'unités par défaut pour les dimensions. */
  lengthUnit: "mm" | "cm" | "m";
  /** Taux de commission par défaut en points de base (1000 = 10 %). */
  defaultCommissionBps: number;
  fundsHolding: FundsHoldingConfig;
  paymentMethods: readonly PaymentMethodConfig[];
  carriers: readonly CarrierConfig[];
  returnPolicy: ReturnPolicyConfig;
  sla: SlaConfig;
}
