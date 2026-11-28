import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY, readConsent, track, trackPurchaseOnce, writeConsent } from "./analytics";

const order = (over: Partial<{ id: string; paymentStatus: string }> = {}) => ({ id: "o1", totalMinor: 1000, currency: "XOF", paymentStatus: "SUCCEEDED", ...over });

describe("analytics : consentement et achats confirmés", () => {
  const gtag = vi.fn();
  beforeEach(() => { localStorage.clear(); gtag.mockClear(); window.gtag = gtag; vi.stubEnv("NEXT_PUBLIC_GA_ID", "G-TEST"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("n'envoie rien sans consentement", () => {
    track("view_item");
    expect(gtag).not.toHaveBeenCalled();
  });
  it("n'envoie rien si le visiteur refuse", () => {
    writeConsent("denied");
    track("search");
    expect(gtag).not.toHaveBeenCalled();
  });
  it("n'envoie rien sans identifiant de mesure configuré, même avec consentement", () => {
    vi.stubEnv("NEXT_PUBLIC_GA_ID", "");
    writeConsent("granted");
    track("search");
    expect(gtag).not.toHaveBeenCalled();
  });
  it("envoie après consentement", () => {
    writeConsent("granted");
    track("add_to_cart", { value: 1 });
    expect(gtag).toHaveBeenCalledWith("event", "add_to_cart", { value: 1 });
  });
  it("ignore une valeur de consentement corrompue", () => {
    localStorage.setItem(CONSENT_KEY, "oui");
    expect(readConsent()).toBeNull();
  });
  it("purchase : jamais tant que le serveur n'a pas confirmé le paiement", () => {
    writeConsent("granted");
    trackPurchaseOnce(order({ paymentStatus: "PENDING" }));
    trackPurchaseOnce(order({ paymentStatus: "FAILED" }));
    expect(gtag).not.toHaveBeenCalled();
  });
  it("purchase : une seule fois par commande", () => {
    writeConsent("granted");
    trackPurchaseOnce(order());
    trackPurchaseOnce(order());
    trackPurchaseOnce(order({ id: "o2" }));
    expect(gtag.mock.calls.filter((c) => c[1] === "purchase")).toHaveLength(2);
  });
});
