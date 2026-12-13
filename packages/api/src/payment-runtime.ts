import type { Effect, PaymentInitiator, PaymentPort, PaymentService } from "@nakul/payments";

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
  /** Port durable : s'il est fourni, les lectures/écritures de paiement passent par PostgreSQL. */
  port?: PaymentPort;
  initiator: PaymentInitiator;
  storefrontUrl: string;
  now: () => number;
  applyEffects: (effects: readonly Effect[]) => void | Promise<void>;
}): PaymentInitiation {
  const base = opts.storefrontUrl.replace(/\/+$/, "");
  return {
    async initiate(input) {
      const payment = opts.port ? await opts.port.findByOrderId(input.orderId) : opts.payments.findByOrderId(input.orderId);
      if (!payment) throw new Error(`Paiement introuvable pour la commande ${input.orderId}`);
      const result = await opts.initiator.initiatePayment({
        amount: input.amount,
        currency: input.currency,
        reference: input.orderId,
        description: `Commande ÑAKUL DARA ${input.orderId}`,
        customer: input.buyer,
        returnUrl: `${base}/commandes/${encodeURIComponent(input.orderId)}`,
      });
      if (opts.port) await opts.port.bindInitiation(payment.id, result.providerTransactionId, result.paymentUrl);
      else opts.payments.bindInitiation(payment.id, result.providerTransactionId, result.paymentUrl);
      return { paymentUrl: result.paymentUrl };
    },
    async sync(orderId) {
      const payment = opts.port ? await opts.port.findByOrderId(orderId) : opts.payments.findByOrderId(orderId);
      if (!payment || (payment.status !== "PENDING" && payment.status !== "INITIATED")) return;
      const outcome = opts.port ? await opts.port.syncPending(payment.id, opts.now()) : await opts.payments.syncPending(payment.id, opts.now());
      if (outcome.status === "APPLIED") await opts.applyEffects(outcome.effects);
    },
  };
}
