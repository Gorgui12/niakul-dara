import { describe, expect, it } from "vitest";
import { getCountryConfig, listCountries } from "./index.js";

describe("config-country", () => {
  it("résout le Sénégal avec XOF sans décimales", () => {
    const sn = getCountryConfig("SN");
    expect(sn.currency).toEqual({ code: "XOF", minorUnitDecimals: 0 });
    expect(sn.timezone).toBe("Africa/Dakar");
  });

  it("La Poste Sénégal : suivi par API disponible, pas de paiement à la livraison, preuve de livraison à confirmer", () => {
    const poste = getCountryConfig("SN").carriers.find((c) => c.id === "la_poste_sn");
    expect(poste?.enabled).toBe(true);
    expect(poste?.capabilities).toMatchObject({
      trackingApi: "available",
      cashOnDelivery: "unavailable",
      proofOfDelivery: "unknown",
    });
  });

  it("PayDunya est le prestataire déclaré mais aucun moyen de paiement n'est actif tant que l'intégration n'existe pas", () => {
    const methods = getCountryConfig("SN").paymentMethods;
    expect(methods.every((m) => m.providerId === "paydunya")).toBe(true);
    expect(methods.filter((m) => m.enabled)).toHaveLength(0);
  });

  it("la plateforme détient les fonds, revue juridique encore en attente", () => {
    expect(getCountryConfig("SN").fundsHolding).toEqual({ model: "PLATFORM_HOLDS_FUNDS", legalReview: "PENDING" });
  });

  it("refuse un pays non configuré", () => {
    expect(() => getCountryConfig("ZZ")).toThrow(/non configuré/);
    expect(listCountries()).toContain("SN");
  });
});
