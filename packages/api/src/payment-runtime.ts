import type { Effect, PaymentInitiator, PaymentService } from "@nakul/payments";

/**
 * Pont entre la boutique et un prestataire capable d'initier un paiement (UnitechPay : Wave/Orange Money).
 * Le cœur `Marketplace` reste synchrone et ignore le réseau : c'est ici que l'appel HTTP d'initiation a lieu,
 * après création de la commande, puis que la référence du prestataire est rattachée au paiement.
 */
export interface PaymentInitiation {
  initiate(input: {
    orderId: string;
    amount: number;
    currency: string;
    buyer: { name: string; email: string; phone?: string };
  }): Promise<{ paymentUrl: string }>;
  /** Vérifie activement un paiement en attente (retour de l'acheteur, webhook perdu). */
  sync(orderId: string): Promise<void>;
}

export function createPaymentInitiation(opts: {
  payments: PaymentService;
  initiator: PaymentInitiator;
  storefrontUrl: string;
  now: () => number;
  applyEffects: (effects: readonly Effect[]) => void;
}): PaymentInitiation {
  const base = opts.storefrontUrl.replace(/\/+$/, "");
  return {
    async initiate(input) {
      const payment = opts.payments.findByOrderId(input.orderId);
      if (!payment) throw new Error(`Paiement introuvable pour la commande ${input.orderId}`);
      const result = await opts.initiator.initiatePayment({
        amount: input.amount,
        currency: input.currency,
        reference: input.orderId,
        description: `Commande ÑAKUL DARA ${input.orderId}`,
        customer: input.buyer,
        returnUrl: `${base}/commandes/${encodeURIComponent(input.orderId)}`,
      });
      opts.payments.bindInitiation(payment.id, result.providerTransactionId, result.paymentUrl);
      return { paymentUrl: result.paymentUrl };
    },
    async sync(orderId) {
      const payment = opts.payments.findByOrderId(orderId);
      if (!payment || (payment.status !== "PENDING" && payment.status !== "INITIATED")) return;
      const outcome = await opts.payments.syncPending(payment.id, opts.now());
      if (outcome.status === "APPLIED") opts.applyEffects(outcome.effects);
    },
  };
}
