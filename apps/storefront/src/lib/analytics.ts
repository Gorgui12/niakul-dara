/**
 * Mesure — fournisseur-agnostique, SANS identifiant fictif. Rien n'est envoyé tant que :
 *  1. NEXT_PUBLIC_GA_ID est défini (sinon `track` ne fait rien) ET
 *  2. le visiteur a accepté la mesure (bandeau de consentement).
 * Distinction importante : les événements de navigation (vues, recherches, panier, début de paiement) sont des intentions
 * côté navigateur. `purchase` n'est émis QUE lorsque le serveur a confirmé le paiement (statut SUCCEEDED relu sur l'API),
 * une seule fois par commande. Pour un chiffre d'affaires comptable, la source de vérité reste le ledger du backend.
 */
export type AnalyticsEvent =
  | "view_item_list" | "view_item" | "search" | "search_no_results" | "filter" | "add_to_cart" | "remove_from_cart"
  | "begin_checkout" | "checkout_error" | "purchase" | "return_request";

export const CONSENT_KEY = "nakul.consent.v1";
export type Consent = "granted" | "denied" | null;

declare global {
  interface Window { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void }
}

export function readConsent(): Consent {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

export function writeConsent(v: "granted" | "denied") {
  try { localStorage.setItem(CONSENT_KEY, v); } catch { /* stockage indisponible */ }
  window.dispatchEvent(new Event("nakul-consent"));
}

export const analyticsEnabled = () => Boolean(process.env["NEXT_PUBLIC_GA_ID"]);

export function track(event: AnalyticsEvent, params: Record<string, unknown> = {}) {
  if (typeof window === "undefined" || !analyticsEnabled() || readConsent() !== "granted") return;
  window.gtag?.("event", event, params);
}

/** `purchase` : une seule fois par commande, uniquement si le paiement est confirmé par le serveur. */
export function trackPurchaseOnce(order: { id: string; totalMinor: number; currency: string; paymentStatus: string }) {
  if (order.paymentStatus !== "SUCCEEDED") return;
  const key = `nakul.purchase.${order.id}`;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
  } catch { /* sans stockage on préfère ne pas risquer un doublon */ return; }
  track("purchase", { transaction_id: order.id, value: order.totalMinor, currency: order.currency });
}
