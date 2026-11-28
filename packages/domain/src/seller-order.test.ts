import { describe, expect, it } from "vitest";
import { isTerminal, transition } from "./seller-order.js";

describe("SellerOrder — machine à états", () => {
  it("parcours nominal jusqu'à COMPLETED", () => {
    let state = "CREATED" as const;
    const steps = [
      { event: "PAYMENT_CONFIRMED", actor: "SYSTEM", proofs: ["PROVIDER_REFERENCE"] },
      { event: "SELLER_ACCEPT", actor: "SELLER" },
      { event: "START_PREPARATION", actor: "SELLER" },
      { event: "MARK_READY", actor: "SELLER" },
      { event: "ASSIGN_PICKUP", actor: "SYSTEM" },
      { event: "PICKUP_DONE", actor: "CARRIER", proofs: ["PARCEL_PHOTO"] },
      { event: "ENTER_TRANSIT", actor: "CARRIER" },
      { event: "OUT_FOR_DELIVERY", actor: "CARRIER" },
      { event: "DELIVERY_CONFIRMED", actor: "CARRIER", proofs: ["DELIVERY_CODE"] },
      { event: "WITHDRAWAL_WINDOW_ELAPSED", actor: "SYSTEM" },
    ] as const;
    let current: string = state;
    for (const step of steps) {
      const r = transition({
        from: current as never,
        event: step.event,
        actor: step.actor,
        proofs: "proofs" in step ? step.proofs : [],
      });
      expect(r.ok, `${current} --${step.event}`).toBe(true);
      if (r.ok) current = r.to;
    }
    expect(current).toBe("COMPLETED");
  });

  it("refuse une transition inexistante", () => {
    const r = transition({ from: "CREATED", event: "MARK_READY", actor: "SELLER" });
    expect(r).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
  });

  it("refuse un acteur non habilité (un vendeur ne confirme pas un paiement)", () => {
    const r = transition({ from: "CREATED", event: "PAYMENT_CONFIRMED", actor: "SELLER", proofs: ["PROVIDER_REFERENCE"] });
    expect(r).toMatchObject({ ok: false, code: "ACTOR_NOT_ALLOWED" });
  });

  it("exige la référence prestataire pour confirmer un paiement", () => {
    const r = transition({ from: "CREATED", event: "PAYMENT_CONFIRMED", actor: "SYSTEM" });
    expect(r).toMatchObject({ ok: false, code: "MISSING_PROOF" });
  });

  it("exige une preuve (code de livraison ou attestation transporteur) pour confirmer une livraison", () => {
    const base = { from: "OUT_FOR_DELIVERY", event: "DELIVERY_CONFIRMED", actor: "CARRIER" } as const;
    expect(transition(base)).toMatchObject({ ok: false, code: "MISSING_PROOF" });
    expect(transition({ ...base, proofs: ["DELIVERY_CODE"] })).toEqual({ ok: true, to: "DELIVERED" });
    expect(transition({ ...base, proofs: ["CARRIER_ATTESTATION"] })).toEqual({ ok: true, to: "DELIVERED" });
    expect(transition({ ...base, proofs: ["PARCEL_PHOTO"] })).toMatchObject({ ok: false, code: "MISSING_PROOF" });
  });

  it("la collecte accepte une photo du colis OU un scan transporteur, mais exige l'une des deux", () => {
    const base = { from: "PICKUP_ASSIGNED", event: "PICKUP_DONE", actor: "CARRIER" } as const;
    expect(transition({ ...base, proofs: ["PARCEL_PHOTO"] })).toEqual({ ok: true, to: "PICKED_UP" });
    expect(transition({ ...base, proofs: ["CARRIER_SCAN"] })).toEqual({ ok: true, to: "PICKED_UP" });
    expect(transition(base)).toMatchObject({ ok: false, code: "MISSING_PROOF" });
  });

  it("un refus vendeur ou un timeout mènent au remboursement", () => {
    const timeout = transition({ from: "PAID", event: "ACCEPTANCE_TIMEOUT", actor: "SYSTEM" });
    expect(timeout).toEqual({ ok: true, to: "REJECTED" });
    const refund = transition({ from: "REJECTED", event: "REFUND_STARTED", actor: "SYSTEM" });
    expect(refund).toEqual({ ok: true, to: "REFUND_PENDING" });
    expect(transition({ from: "REFUND_PENDING", event: "REFUND_DONE", actor: "SYSTEM" })).toEqual({ ok: true, to: "REFUNDED" });
  });

  it("un échec de livraison peut être reprogrammé ou retourné au vendeur", () => {
    expect(transition({ from: "DELIVERY_FAILED", event: "RESCHEDULE", actor: "OPERATOR" })).toEqual({ ok: true, to: "OUT_FOR_DELIVERY" });
    expect(transition({ from: "DELIVERY_FAILED", event: "RETURN_TO_SELLER", actor: "OPERATOR" })).toEqual({ ok: true, to: "RETURN_TO_SELLER" });
  });

  it("on ne peut plus annuler une commande déjà expédiée", () => {
    const r = transition({ from: "PICKED_UP", event: "CANCEL", actor: "BUYER" });
    expect(r).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
  });

  it("identifie les états terminaux", () => {
    expect(isTerminal("REFUNDED")).toBe(true);
    expect(isTerminal("COMPLETED")).toBe(true);
    expect(isTerminal("PAID")).toBe(false);
  });
});
