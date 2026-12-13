import type { Anomaly, InitiateInput, Payment, PaymentPort, ProviderEvent, WebhookOutcome } from "@nakul/payments";
import type { PgPaymentService } from "./pg-payments.js";
import { PgLedgerPort } from "./pg-ledger-port.js";

/** Adaptateur PostgreSQL du {@link PaymentPort} : machine à états et ledger transactionnels. */
export class PgPaymentPort implements PaymentPort {
  readonly ledger: PgLedgerPort;

  constructor(private readonly service: PgPaymentService) {
    this.ledger = new PgLedgerPort(service.ledger);
  }

  initiate(input: InitiateInput): Promise<Payment> {
    return this.service.initiate(input);
  }

  get(paymentId: string): Promise<Payment | undefined> {
    return this.service.get(paymentId);
  }

  list(): Promise<readonly Payment[]> {
    return this.service.list();
  }

  findByOrderId(orderId: string): Promise<Payment | undefined> {
    return this.service.findByOrderId(orderId);
  }

  bindInitiation(paymentId: string, providerReference: string, paymentUrl: string): Promise<void> {
    return this.service.bindInitiation(paymentId, providerReference, paymentUrl);
  }

  anomalies(): Promise<readonly Anomaly[]> {
    return this.service.anomalies();
  }

  handleWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    return this.service.handleWebhook(rawBody, signature);
  }

  flagUnconfirmed(event: ProviderEvent, detail: string): Promise<WebhookOutcome> {
    return this.service.flagUnconfirmed(event, detail);
  }

  expireIfDue(paymentId: string, now: number): Promise<WebhookOutcome> {
    return this.service.expireIfDue(paymentId, now);
  }

  syncPending(paymentId: string, now?: number): Promise<WebhookOutcome> {
    return this.service.syncPending(paymentId, now);
  }
}
