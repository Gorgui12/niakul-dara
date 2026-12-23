import { MemoryLedgerPort, type LedgerPort } from "@nakul/ledger";
import type { ProviderEvent } from "./provider.js";
import { type Anomaly, type InitiateInput, type Payment, type WebhookOutcome, PaymentService } from "./service.js";

/**
 * Port asynchrone des paiements : machine à états, webhooks idempotents et ledger, prêt pour
 * PostgreSQL (`PgPaymentPort`). `MemoryPaymentPort` conserve le service en mémoire comme oracle.
 */
export interface PaymentPort {
  readonly ledger: LedgerPort;
  initiate(input: InitiateInput): Promise<Payment>;
  get(paymentId: string): Promise<Payment | undefined>;
  list(): Promise<readonly Payment[]>;
  findByOrderId(orderId: string): Promise<Payment | undefined>;
  bindInitiation(paymentId: string, providerReference: string, paymentUrl: string): Promise<void>;
  anomalies(): Promise<readonly Anomaly[]>;
  handleWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome>;
  handleNotification?(rawBody: string, signature: string | undefined): Promise<WebhookOutcome>;
  flagUnconfirmed(event: ProviderEvent, detail: string): Promise<WebhookOutcome>;
  expireIfDue(paymentId: string, now: number): Promise<WebhookOutcome>;
  syncPending(paymentId: string, now?: number): Promise<WebhookOutcome>;
}

/** Adaptateur mémoire : expose le {@link PaymentService} synchrone derrière le port asynchrone. */
export class MemoryPaymentPort implements PaymentPort {
  readonly ledger: MemoryLedgerPort;

  constructor(private readonly service: PaymentService) {
    this.ledger = new MemoryLedgerPort(service.ledger);
  }

  async initiate(input: InitiateInput): Promise<Payment> {
    return this.service.initiate(input);
  }

  async get(paymentId: string): Promise<Payment | undefined> {
    return this.service.get(paymentId);
  }

  async list(): Promise<readonly Payment[]> {
    return this.service.list();
  }

  async findByOrderId(orderId: string): Promise<Payment | undefined> {
    return this.service.findByOrderId(orderId);
  }

  async bindInitiation(paymentId: string, providerReference: string, paymentUrl: string): Promise<void> {
    this.service.bindInitiation(paymentId, providerReference, paymentUrl);
  }

  async anomalies(): Promise<readonly Anomaly[]> {
    return this.service.anomalies();
  }

  async handleWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    return this.service.handleWebhook(rawBody, signature);
  }

  async handleNotification(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    return this.service.handleNotification(rawBody, signature);
  }

  async flagUnconfirmed(event: ProviderEvent, detail: string): Promise<WebhookOutcome> {
    return this.service.flagUnconfirmed(event, detail);
  }

  async expireIfDue(paymentId: string, now: number): Promise<WebhookOutcome> {
    return this.service.expireIfDue(paymentId, now);
  }

  async syncPending(paymentId: string, now?: number): Promise<WebhookOutcome> {
    return this.service.syncPending(paymentId, now);
  }
}
