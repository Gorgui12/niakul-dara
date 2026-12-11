import { describe, expect, it } from "vitest";
import { getCountryConfig, listCountries } from "./index.js";

describe("config-country", () => {
  it("résout le Sénégal avec XOF sans décimales", () => {
    const sn = getCountryConfig("SN");
    expect(sn.currency).toEqual({ code: "XOF", minorUnitDecimals: 0 });
    expect(sn.timezone).toBe("Africa/Dakar");
  });

  it("La Poste Sénégal : intégration API reportée, capacités renseignées pour la v2", () => {
    const poste = getCountryConfig("SN").carriers.find((c) => c.id === "la_poste_sn");
    expect(poste?.enabled).toBe(false);
    expect(poste?.capabilities).toMatchObject({
      trackingApi: "available",
      cashOnDelivery: "unavailable",
      proofOfDelivery: "unknown",
    });
  });

  it("UnitechPay est le prestataire actif pour Wave et Orange Money", () => {
    const methods = getCountryConfig("SN").paymentMethods;
    expect(methods.every((m) => m.providerId === "unitechpay")).toBe(true);
    expect(methods.filter((m) => m.enabled).map((m) => m.id)).toEqual(["mobile_money_wave", "mobile_money_orange"]);
  });

  it("la plateforme détient les fonds, revue juridique encore en attente", () => {
    expect(getCountryConfig("SN").fundsHolding).toEqual({ model: "PLATFORM_HOLDS_FUNDS", legalReview: "PENDING" });
  });

  it("refuse un pays non configuré", () => {
    expect(() => getCountryConfig("ZZ")).toThrow(/non configuré/);
    expect(listCountries()).toContain("SN");
  });
});
