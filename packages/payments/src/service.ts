import { Ledger } from "@nakul/ledger";
import { receiveNotification } from "./notification.js";
import { type PaymentState, nextPaymentState, wasCaptured } from "./payment.js";
import { type PaymentProvider, type ProviderEvent, ProviderError } from "./provider.js";

/**
 * Service de paiement : webhooks idempotents → machine à états → écritures du ledger.
 * Source : Blueprint, Partie 2 §3.2, §3.5 et §4. Implémentation en mémoire (comportement de référence).
 *
 * Convention ledger : les fonds clients en attente sont suivis PAR COMMANDE (ownerId = orderId sur
 * CUSTOMER_FUNDS_HELD), ce qui permet de savoir si un remboursement peut encore être prélevé dessus.
 */

export type AnomalyKind =
  | "UNKNOWN_PAYMENT"
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "LATE_SUCCESS_AFTER_EXPIRY"
  | "CONFLICTING_EVENT"
  | "REFUND_EXCEEDS_PAYMENT"
  | "REFUND_AFTER_RELEASE"
  | "DISPUTE_OPENED"
  | "NOTIFICATION_NOT_CONFIRMED";

export interface Anomaly {
  id: string;
  kind: AnomalyKind;
  paymentId?: string;
  providerEventId?: string;
  detail: string;
  status: "OPEN";
}

export type Effect =
  | { type: "PAYMENT_CONFIRMED"; orderId: string; paymentId: string; providerReference: string }
  | { type: "PAYMENT_FAILED"; orderId: string; paymentId: string }
  | { type: "PAYMENT_EXPIRED"; orderId: string; paymentId: string }
  | { type: "REFUND_RECORDED"; orderId: string; paymentId: string; amount: number };

export type WebhookOutcome =
  | { status: "REJECTED"; code: "INVALID_SIGNATURE" | "MALFORMED_EVENT" }
  | { status: "DUPLICATE" }
  | { status: "DEFERRED" }
  | { status: "IGNORED"; reason: string }
  | { status: "ANOMALY"; anomaly: Anomaly }
  | { status: "APPLIED"; effects: readonly Effect[] };

export interface Payment {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  providerReference: string;
  status: PaymentState;
  /** Montant capturé et enregistré au ledger (null tant qu'aucun succès n'a été comptabilisé). */
  capturedAmount: number | null;
  refundedAmount: number;
  /** URL de paiement du prestataire, si une initiation a eu lieu (Wave/Orange Money). */
  providerPaymentUrl: string | null;
  expiresAt: number;
  /** Événements arrivés trop tôt (ex. remboursement avant succès), rejoués par séquence. */
  deferred: ProviderEvent[];
  lastSuccessSequence: number | null;
}

export interface InitiateInput {
  paymentId: string;
  orderId: string;
  amount: number;
  currency: string;
  providerReference: string;
  /** Horloge injectée (ms epoch) : pas d'horloge implicite. */
  now: number;
  ttlMinutes: number;
}

export class PaymentService {
  private readonly payments = new Map<string, Payment>();
  private readonly byReference = new Map<string, string>();
  private readonly processedEvents = new Set<string>();
  private readonly anomalyList: Anomaly[] = [];

  constructor(
    readonly ledger: Ledger,
    private readonly provider: PaymentProvider,
  ) {}

  /** Crée le paiement en attente. Idempotent par paymentId. */
  initiate(input: InitiateInput): Payment {
    const existing = this.payments.get(input.paymentId);
    if (existing) return existing;
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new RangeError("Montant invalide");
    if (this.byReference.has(input.providerReference)) throw new Error("Référence prestataire déjà utilisée");
    const status = nextPaymentState("INITIATED", "MARK_PENDING");
    const payment: Payment = {
      id: input.paymentId,
      orderId: input.orderId,
      amount: input.amount,
      currency: input.currency,
      providerReference: input.providerReference,
      status: status ?? "PENDING",
      capturedAmount: null,
      refundedAmount: 0,
      providerPaymentUrl: null,
      expiresAt: input.now + input.ttlMinutes * 60_000,
      deferred: [],
      lastSuccessSequence: null,
    };
    this.payments.set(payment.id, payment);
    this.byReference.set(payment.providerReference, payment.id);
    return payment;
  }

  get(paymentId: string): Readonly<Payment> | undefined {
    return this.payments.get(paymentId);
  }

  list(): readonly Readonly<Payment>[] {
    return [...this.payments.values()];
  }

  /**
   * Hydrate le cache mémoire depuis une source durable (PostgreSQL) : le service reste l'oracle de
   * lecture (vues, tableaux de bord) tandis que les mutations passent par le port asynchrone.
   * Idempotent : un paiement déjà présent est remplacé, la référence prestataire est réindexée.
   */
  restore(payment: Payment): void {
    const previous = this.payments.get(payment.id);
    if (previous && previous.providerReference !== payment.providerReference && this.byReference.get(previous.providerReference) === payment.id) {
      this.byReference.delete(previous.providerReference);
    }
    const owner = this.byReference.get(payment.providerReference);
    if (owner && owner !== payment.id) throw new Error("Référence prestataire déjà utilisée");
    this.payments.set(payment.id, { ...payment, deferred: [...payment.deferred] });
    this.byReference.set(payment.providerReference, payment.id);
  }

  /** Paiement associé à une commande (un seul par commande dans le modèle actuel). */
  findByOrderId(orderId: string): Payment | undefined {
    for (const p of this.payments.values()) if (p.orderId === orderId) return p;
    return undefined;
  }

  /**
   * Rattache la référence réelle du prestataire (ex. `transaction_id` UnitechPay renvoyé à l'initiation)
   * et l'URL de paiement. La référence provisoire interne est remplacée : les notifications, qui portent la
   * référence du prestataire, pourront alors être rapprochées.
   */
  bindInitiation(paymentId: string, providerReference: string, paymentUrl: string): void {
    const payment = this.require(paymentId);
    if (payment.status !== "PENDING" && payment.status !== "INITIATED") {
      throw new Error(`Paiement ${payment.status} : initiation impossible`);
    }
    if (!providerReference) throw new Error("Référence prestataire obligatoire");
    const owner = this.byReference.get(providerReference);
    if (owner && owner !== payment.id) throw new Error("Référence prestataire déjà utilisée");
    this.byReference.delete(payment.providerReference);
    payment.providerReference = providerReference;
    payment.providerPaymentUrl = paymentUrl;
    this.byReference.set(providerReference, payment.id);
  }

  anomalies(): readonly Anomaly[] {
    return this.anomalyList;
  }

  async handleNotification(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    return receiveNotification(this, this.provider, rawBody, signature);
  }

  /** Point d'entrée des webhooks : vérifie la signature, dédoublonne, applique. */
  handleWebhook(rawBody: string, signature: string | undefined): WebhookOutcome {
    let event: ProviderEvent;
    try {
      event = this.provider.verifyAndParse(rawBody, signature);
    } catch (e) {
      if (e instanceof ProviderError) return { status: "REJECTED", code: e.code };
      throw e;
    }
    if (this.processedEvents.has(event.providerEventId)) return { status: "DUPLICATE" };
    this.processedEvents.add(event.providerEventId);
    return this.apply(event);
  }

  /**
   * Signale une notification que l'API du prestataire n'a pas confirmée (authentification faible ou contradiction).
   * Aucun effet sur le paiement ni le ledger ; l'événement n'est PAS marqué traité (une vraie notification
   * ultérieure pourra aboutir) et l'anomalie n'est ouverte qu'une fois par événement.
   */
  flagUnconfirmed(event: ProviderEvent, detail: string): WebhookOutcome {
    const existing = this.anomalyList.find(
      (a) => a.kind === "NOTIFICATION_NOT_CONFIRMED" && a.providerEventId === event.providerEventId,
    );
    if (existing) return { status: "ANOMALY", anomaly: existing };
    const paymentId = this.byReference.get(event.providerReference);
    const payment = paymentId ? this.payments.get(paymentId) : undefined;
    return this.anomaly("NOTIFICATION_NOT_CONFIRMED", detail, payment, event);
  }

  /**
   * Expire un paiement en attente une fois son délai écoulé, APRÈS interrogation active du prestataire :
   * un paiement réussi dont le webhook s'est perdu est confirmé au lieu d'être expiré.
   */
  async expireIfDue(paymentId: string, now: number): Promise<WebhookOutcome> {
    const payment = this.require(paymentId);
    if (payment.status !== "PENDING") return { status: "IGNORED", reason: `Paiement ${payment.status}, rien à expirer` };
    if (now < payment.expiresAt) return { status: "IGNORED", reason: "Délai non échu" };

    const status = await this.provider.fetchStatus(payment.providerReference);
    if (status.state === "SUCCEEDED") {
      return this.applyPolledSuccess(payment, status.amount, status.currency, now);
    }
    if (status.state === "FAILED") return this.fail(payment);

    const next = nextPaymentState(payment.status, "EXPIRE");
    if (!next) return { status: "IGNORED", reason: "Transition impossible" };
    payment.status = next;
    return { status: "APPLIED", effects: [{ type: "PAYMENT_EXPIRED", orderId: payment.orderId, paymentId: payment.id }] };
  }

  /**
   * Vérification active d'un paiement encore en attente (retour de l'acheteur depuis la page du prestataire,
   * ou filet de sécurité si le webhook se perd). Idempotent. Ne expire rien : l'expiration reste `expireIfDue`.
   */
  async syncPending(paymentId: string, now: number = Date.now()): Promise<WebhookOutcome> {
    const payment = this.require(paymentId);
    if (payment.status !== "PENDING" && payment.status !== "INITIATED") {
      return { status: "IGNORED", reason: `Paiement ${payment.status}, rien à synchroniser` };
    }
    const status = await this.provider.fetchStatus(payment.providerReference);
    if (status.state === "SUCCEEDED") {
      return this.applyPolledSuccess(payment, status.amount, status.currency, now);
    }
    if (status.state === "FAILED") return this.fail(payment);
    return { status: "IGNORED", reason: "Paiement toujours en attente chez le prestataire" };
  }

  /** Applique un succès obtenu par interrogation active (clé de dédoublonnage stable par paiement). */
  private applyPolledSuccess(payment: Payment, amount: number, currency: string, now: number): WebhookOutcome {
    const key = `poll:${payment.providerReference}:succeeded`;
    if (this.processedEvents.has(key)) return { status: "DUPLICATE" };
    this.processedEvents.add(key);
    return this.apply({
      providerEventId: key,
      type: "payment.succeeded",
      providerReference: payment.providerReference,
      amount,
      currency,
      sequence: 0,
      occurredAt: new Date(now).toISOString(),
    });
  }

  // ───────────────────────────── interne ─────────────────────────────

  private apply(event: ProviderEvent): WebhookOutcome {
    const paymentId = this.byReference.get(event.providerReference);
    const payment = paymentId ? this.payments.get(paymentId) : undefined;
    if (!payment) {
      return this.anomaly("UNKNOWN_PAYMENT", `Référence inconnue : ${event.providerReference}`, undefined, event);
    }
    switch (event.type) {
      case "payment.succeeded":
        return this.onSucceeded(payment, event);
      case "payment.failed":
        return this.onFailed(payment, event);
      case "payment.refunded":
        return this.onRefunded(payment, event);
      case "payment.disputed":
        return this.onDisputed(payment, event);
    }
  }

  private onSucceeded(payment: Payment, event: ProviderEvent): WebhookOutcome {
    if (wasCaptured(payment.status)) return { status: "IGNORED", reason: "Succès déjà enregistré" };
    if (event.currency !== payment.currency) {
      return this.anomaly("CURRENCY_MISMATCH", `Devise reçue ${event.currency}, attendue ${payment.currency}`, payment, event);
    }
    if (event.amount !== payment.amount) {
      return this.anomaly(
        "AMOUNT_MISMATCH",
        `Montant reçu ${event.amount}, attendu ${payment.amount} : paiement NON confirmé`,
        payment,
        event,
      );
    }
    const wasExpired = payment.status === "EXPIRED";
    const next = nextPaymentState(payment.status, "SUCCEED");
    if (!next) return { status: "IGNORED", reason: `Succès impossible depuis ${payment.status}` };

    // L'argent est réellement reçu : on le comptabilise, une seule fois par paiement (clé métier).
    this.ledger.post({
      idempotencyKey: `psp-capture:${payment.id}`,
      currency: payment.currency,
      description: `Encaissement ${payment.providerReference}`,
      reference: payment.orderId,
      postings: [
        { account: "PSP_CLEARING", side: "DEBIT", amount: payment.amount },
        { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: payment.amount, ownerId: payment.orderId },
      ],
    });
    payment.status = next;
    payment.capturedAmount = payment.amount;
    payment.lastSuccessSequence = event.sequence;

    const effects: Effect[] = [
      { type: "PAYMENT_CONFIRMED", orderId: payment.orderId, paymentId: payment.id, providerReference: payment.providerReference },
    ];

    if (wasExpired) {
      // La commande a pu être annulée entre-temps : décision humaine (rembourser ou rétablir).
      this.anomaly("LATE_SUCCESS_AFTER_EXPIRY", "Paiement réussi après expiration : rembourser ou rétablir la commande", payment, event);
    }

    // Rejoue les événements arrivés avant le succès, dans l'ordre de leur séquence.
    const pending = [...payment.deferred].sort((a, b) => a.sequence - b.sequence);
    payment.deferred = [];
    for (const deferred of pending) {
      const outcome = this.apply(deferred);
      if (outcome.status === "APPLIED") effects.push(...outcome.effects);
    }
    return { status: "APPLIED", effects };
  }

  private onFailed(payment: Payment, event: ProviderEvent): WebhookOutcome {
    if (wasCaptured(payment.status)) {
      if (payment.lastSuccessSequence !== null && event.sequence < payment.lastSuccessSequence) {
        return { status: "IGNORED", reason: "Échec périmé (séquence antérieure au succès)" };
      }
      return this.anomaly("CONFLICTING_EVENT", "Échec reçu après un succès enregistré", payment, event);
    }
    return this.fail(payment);
  }

  private fail(payment: Payment): WebhookOutcome {
    const next = nextPaymentState(payment.status, "FAIL");
    if (!next) return { status: "IGNORED", reason: `Échec sans effet depuis ${payment.status}` };
    payment.status = next;
    return { status: "APPLIED", effects: [{ type: "PAYMENT_FAILED", orderId: payment.orderId, paymentId: payment.id }] };
  }

  private onRefunded(payment: Payment, event: ProviderEvent): WebhookOutcome {
    if (!wasCaptured(payment.status)) {
      // Arrivé avant le succès : on le garde et on le rejoue après.
      payment.deferred.push(event);
      return { status: "DEFERRED" };
    }
    if (event.amount <= 0) return this.anomaly("AMOUNT_MISMATCH", "Montant de remboursement nul", payment, event);
    if (payment.refundedAmount + event.amount > payment.amount) {
      return this.anomaly(
        "REFUND_EXCEEDS_PAYMENT",
        `Remboursements cumulés ${payment.refundedAmount + event.amount} > paiement ${payment.amount}`,
        payment,
        event,
      );
    }
    const held = this.ledger.balance("CUSTOMER_FUNDS_HELD", payment.orderId);
    if (held < event.amount) {
      // Les fonds ont déjà été répartis (vendeur/commission) : un humain doit gérer l'inversion.
      return this.anomaly(
        "REFUND_AFTER_RELEASE",
        `Fonds en attente ${held} < remboursement ${event.amount} : inversion commission/vendeur requise`,
        payment,
        event,
      );
    }
    this.ledger.post({
      idempotencyKey: `psp-refund:${event.providerEventId}`,
      currency: payment.currency,
      description: `Remboursement ${payment.providerReference}`,
      reference: payment.orderId,
      postings: [
        { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: event.amount, ownerId: payment.orderId },
        { account: "PSP_CLEARING", side: "CREDIT", amount: event.amount },
      ],
    });
    payment.refundedAmount += event.amount;
    const full = payment.refundedAmount === payment.amount;
    const next = nextPaymentState(payment.status, full ? "REFUND_FULL" : "REFUND_PARTIAL");
    if (next) payment.status = next;
    return {
      status: "APPLIED",
      effects: [{ type: "REFUND_RECORDED", orderId: payment.orderId, paymentId: payment.id, amount: event.amount }],
    };
  }

  private onDisputed(payment: Payment, event: ProviderEvent): WebhookOutcome {
    if (!wasCaptured(payment.status)) {
      payment.deferred.push(event);
      return { status: "DEFERRED" };
    }
    const next = nextPaymentState(payment.status, "DISPUTE");
    if (next) payment.status = next;
    // Aucune écriture automatique : la décision (accepter/contester) reste humaine.
    return this.anomaly("DISPUTE_OPENED", "Contestation ouverte chez le prestataire : décision humaine requise", payment, event);
  }

  private anomaly(kind: AnomalyKind, detail: string, payment: Payment | undefined, event: ProviderEvent): WebhookOutcome {
    const anomaly: Anomaly = {
      id: `anomaly_${this.anomalyList.length + 1}`,
      kind,
      detail,
      status: "OPEN",
      providerEventId: event.providerEventId,
      ...(payment ? { paymentId: payment.id } : {}),
    };
    this.anomalyList.push(anomaly);
    return { status: "ANOMALY", anomaly };
  }

  private require(paymentId: string): Payment {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`Paiement inconnu : ${paymentId}`);
    return p;
  }
}
