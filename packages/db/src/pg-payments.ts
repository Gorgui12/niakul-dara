import { randomUUID } from "node:crypto";
import {
  type Anomaly,
  type AnomalyKind,
  type Effect,
  type InitiateInput,
  type Payment,
  type PaymentProvider,
  type ProviderEvent,
  ProviderError,
  receiveNotification,
  type WebhookOutcome,
  nextPaymentState,
  wasCaptured,
} from "@nakul/payments";
import type { PgLedger } from "./pg-ledger.js";
import { withTransaction, type Db, type SqlDatabase } from "./pg-tx.js";

interface PaymentRow {
  id: string;
  order_id: string;
  amount: string;
  currency: string;
  provider_reference: string;
  status: Payment["status"];
  captured_amount: string | null;
  refunded_amount: string;
  provider_payment_url: string | null;
  expires_at_ms: string;
  last_success_sequence: number | null;
}

interface EventRow {
  payload: ProviderEvent;
  sequence_number: number | null;
}

const PAYMENT_COLS = `id, order_id, amount::text, currency, provider_reference, status, captured_amount::text, refunded_amount::text,
  provider_payment_url, round(extract(epoch from expires_at) * 1000)::bigint::text AS expires_at_ms, last_success_sequence`;

function toPayment(row: PaymentRow, deferred: ProviderEvent[]): Payment {
  return {
    id: row.id,
    orderId: row.order_id,
    amount: Number(row.amount),
    currency: row.currency.trim(),
    providerReference: row.provider_reference,
    status: row.status,
    capturedAmount: row.captured_amount === null ? null : Number(row.captured_amount),
    refundedAmount: Number(row.refunded_amount),
    providerPaymentUrl: row.provider_payment_url,
    expiresAt: Number(row.expires_at_ms),
    deferred,
    lastSuccessSequence: row.last_success_sequence,
  };
}

/**
 * Service de paiement PostgreSQL : même machine à états et mêmes effets que {@link PaymentService} en mémoire,
 * mais chaque événement est dédoublonné et appliqué avec ses écritures comptables dans UNE transaction.
 * Le rejeu d'une notification est inoffensif, y compris entre plusieurs instances (clé primaire en base).
 */
export class PgPaymentService {
  constructor(
    private readonly db: SqlDatabase,
    readonly ledger: PgLedger,
    private readonly provider: PaymentProvider,
  ) {}

  private async findRowIn(db: Db, where: string, param: string): Promise<PaymentRow | undefined> {
    const r = await db.query<PaymentRow>(`SELECT ${PAYMENT_COLS} FROM payments WHERE ${where} = $1`, [param]);
    return r.rows[0];
  }

  private async deferredIn(db: Db, reference: string): Promise<ProviderEvent[]> {
    const r = await db.query<EventRow>(
      `SELECT payload, sequence_number FROM provider_events
       WHERE status = 'DEFERRED' AND payload->>'providerReference' = $1 ORDER BY sequence_number NULLS LAST, received_at`,
      [reference],
    );
    return r.rows.map((x) => x.payload);
  }

  private async loadIn(db: Db, paymentId: string): Promise<Payment | undefined> {
    const row = await this.findRowIn(db, "id", paymentId);
    if (!row) return undefined;
    return toPayment(row, await this.deferredIn(db, row.provider_reference));
  }

  private async requireIn(db: Db, paymentId: string): Promise<Payment> {
    const p = await this.loadIn(db, paymentId);
    if (!p) throw new Error(`Paiement inconnu : ${paymentId}`);
    return p;
  }

  async initiate(input: InitiateInput): Promise<Payment> {
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new RangeError("Montant invalide");
    return withTransaction(this.db, async (tx) => {
      const existing = await this.findRowIn(tx, "id", input.paymentId);
      if (existing) return toPayment(existing, await this.deferredIn(tx, existing.provider_reference));
      const status = nextPaymentState("INITIATED", "MARK_PENDING") ?? "PENDING";
      await tx.query(
        `INSERT INTO payments (id, order_id, amount, currency, provider_reference, status, captured_amount, refunded_amount, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,NULL,0, to_timestamp($7::double precision / 1000))`,
        [input.paymentId, input.orderId, input.amount, input.currency, input.providerReference, status, input.now + input.ttlMinutes * 60_000],
      );
      return this.requireIn(tx, input.paymentId);
    });
  }

  async get(paymentId: string): Promise<Payment | undefined> {
    return this.loadIn(this.db, paymentId);
  }

  async list(): Promise<Payment[]> {
    const r = await this.db.query<PaymentRow>(`SELECT ${PAYMENT_COLS} FROM payments ORDER BY created_at`);
    return Promise.all(r.rows.map(async (row) => toPayment(row, await this.deferredIn(this.db, row.provider_reference))));
  }

  async findByOrderId(orderId: string): Promise<Payment | undefined> {
    const row = await this.findRowIn(this.db, "order_id", orderId);
    return row && toPayment(row, await this.deferredIn(this.db, row.provider_reference));
  }

  async bindInitiation(paymentId: string, providerReference: string, paymentUrl: string): Promise<void> {
    if (!providerReference) throw new Error("Référence prestataire obligatoire");
    await withTransaction(this.db, async (tx) => {
      const payment = await this.requireIn(tx, paymentId);
      if (payment.status !== "PENDING" && payment.status !== "INITIATED") {
        throw new Error(`Paiement ${payment.status} : initiation impossible`);
      }
      const owner = await this.findRowIn(tx, "provider_reference", providerReference);
      if (owner && owner.id !== payment.id) throw new Error("Référence prestataire déjà utilisée");
      await tx.query(`UPDATE payments SET provider_reference = $2, provider_payment_url = $3 WHERE id = $1`, [paymentId, providerReference, paymentUrl]);
    });
  }

  async anomalies(): Promise<Anomaly[]> {
    const r = await this.db.query<{ id: string; kind: AnomalyKind; payment_id: string | null; provider_event_id: string | null; detail: string; status: "OPEN" }>(
      `SELECT id, kind, payment_id, provider_event_id, detail, status FROM payment_anomalies ORDER BY created_at`,
    );
    return r.rows.map((x) => ({ id: x.id, kind: x.kind, detail: x.detail, status: x.status, ...(x.payment_id ? { paymentId: x.payment_id } : {}), ...(x.provider_event_id ? { providerEventId: x.provider_event_id } : {}) }));
  }

  async handleWebhook(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    let event: ProviderEvent;
    try {
      event = this.provider.verifyAndParse(rawBody, signature);
    } catch (e) {
      if (e instanceof ProviderError) return { status: "REJECTED", code: e.code };
      throw e;
    }
    return withTransaction(this.db, (tx) => this.process(tx, event));
  }

  handleNotification(rawBody: string, signature: string | undefined): Promise<WebhookOutcome> {
    return receiveNotification(this, this.provider, rawBody, signature);
  }

  private async process(tx: Db, event: ProviderEvent, status = "PROCESSED"): Promise<WebhookOutcome> {
    const ins = await tx.query(
      `INSERT INTO provider_events (provider, provider_event_id, payload, type, sequence_number, amount, currency, occurred_at, status)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING provider_event_id`,
      [this.provider.id, event.providerEventId, JSON.stringify(event), event.type, event.sequence, event.amount, event.currency, event.occurredAt, status],
    );
    if (ins.rows.length === 0) return { status: "DUPLICATE" };
    return this.apply(tx, event);
  }

  async flagUnconfirmed(event: ProviderEvent, detail: string): Promise<WebhookOutcome> {
    return withTransaction(this.db, async (tx) => {
      const existing = await tx.query<{ id: string; kind: AnomalyKind; payment_id: string | null; provider_event_id: string; detail: string; status: "OPEN" }>(
        `SELECT id, kind, payment_id, provider_event_id, detail, status FROM payment_anomalies
         WHERE kind = 'NOTIFICATION_NOT_CONFIRMED' AND provider_event_id = $1 LIMIT 1`, [event.providerEventId]);
      const row = existing.rows[0];
      if (row) return { status: "ANOMALY", anomaly: { id: row.id, kind: row.kind, detail: row.detail, status: row.status, providerEventId: row.provider_event_id, ...(row.payment_id ? { paymentId: row.payment_id } : {}) } };
      return this.anomaly(tx, "NOTIFICATION_NOT_CONFIRMED", detail, await this.loadByRefIn(tx, event.providerReference), event);
    });
  }

  async expireIfDue(paymentId: string, now: number): Promise<WebhookOutcome> {
    const payment = await this.get(paymentId);
    if (!payment) throw new Error(`Paiement inconnu : ${paymentId}`);
    if (payment.status !== "PENDING") return { status: "IGNORED", reason: `Paiement ${payment.status}, rien à expirer` };
    if (now < payment.expiresAt) return { status: "IGNORED", reason: "Délai non échu" };
    const status = await this.provider.fetchStatus(payment.providerReference);
    if (status.state === "SUCCEEDED") return this.applyPolledSuccess(payment, status.amount, status.currency, now);
    if (status.state === "FAILED") return this.failOutcome(paymentId);
    return withTransaction(this.db, async (tx) => {
      const current = await this.requireIn(tx, paymentId);
      const next = nextPaymentState(current.status, "EXPIRE");
      if (!next) return { status: "IGNORED", reason: "Transition impossible" };
      await tx.query(`UPDATE payments SET status = $2 WHERE id = $1`, [paymentId, next]);
      return { status: "APPLIED", effects: [{ type: "PAYMENT_EXPIRED", orderId: current.orderId, paymentId: current.id }] };
    });
  }

  async syncPending(paymentId: string, now: number = Date.now()): Promise<WebhookOutcome> {
    const payment = await this.get(paymentId);
    if (!payment) throw new Error(`Paiement inconnu : ${paymentId}`);
    if (payment.status !== "PENDING" && payment.status !== "INITIATED") {
      return { status: "IGNORED", reason: `Paiement ${payment.status}, rien à synchroniser` };
    }
    const status = await this.provider.fetchStatus(payment.providerReference);
    if (status.state === "SUCCEEDED") return this.applyPolledSuccess(payment, status.amount, status.currency, now);
    if (status.state === "FAILED") return this.failOutcome(paymentId);
    return { status: "IGNORED", reason: "Paiement toujours en attente chez le prestataire" };
  }

  private async applyPolledSuccess(payment: Payment, amount: number, currency: string, now: number): Promise<WebhookOutcome> {
    const key = `poll:${payment.providerReference}:succeeded`;
    const seen = await this.db.query(`SELECT 1 FROM provider_events WHERE provider = $1 AND provider_event_id = $2`, [this.provider.id, key]);
    if (seen.rows.length > 0) return { status: "DUPLICATE" };
    return withTransaction(this.db, (tx) => this.process(tx, {
      providerEventId: key,
      type: "payment.succeeded",
      providerReference: payment.providerReference,
      amount,
      currency,
      sequence: 0,
      occurredAt: new Date(now).toISOString(),
    }));
  }

  private async failOutcome(paymentId: string): Promise<WebhookOutcome> {
    return withTransaction(this.db, async (tx) => {
      const payment = await this.requireIn(tx, paymentId);
      return this.failIn(tx, payment);
    });
  }

  private async loadByRefIn(db: Db, reference: string): Promise<Payment | undefined> {
    const row = await this.findRowIn(db, "provider_reference", reference);
    return row && toPayment(row, await this.deferredIn(db, row.provider_reference));
  }

  private async apply(tx: Db, event: ProviderEvent): Promise<WebhookOutcome> {
    const payment = await this.loadByRefIn(tx, event.providerReference);
    if (!payment) return this.anomaly(tx, "UNKNOWN_PAYMENT", `Référence inconnue : ${event.providerReference}`, undefined, event);
    switch (event.type) {
      case "payment.succeeded": return this.onSucceeded(tx, payment, event);
      case "payment.failed": return this.onFailed(tx, payment, event);
      case "payment.refunded": return this.onRefunded(tx, payment, event);
      case "payment.disputed": return this.onDisputed(tx, payment, event);
    }
  }

  private async onSucceeded(tx: Db, payment: Payment, event: ProviderEvent): Promise<WebhookOutcome> {
    if (wasCaptured(payment.status)) return { status: "IGNORED", reason: "Succès déjà enregistré" };
    if (event.currency !== payment.currency) return this.anomaly(tx, "CURRENCY_MISMATCH", `Devise reçue ${event.currency}, attendue ${payment.currency}`, payment, event);
    if (event.amount !== payment.amount) return this.anomaly(tx, "AMOUNT_MISMATCH", `Montant reçu ${event.amount}, attendu ${payment.amount} : paiement NON confirmé`, payment, event);
    const wasExpired = payment.status === "EXPIRED";
    const next = nextPaymentState(payment.status, "SUCCEED");
    if (!next) return { status: "IGNORED", reason: `Succès impossible depuis ${payment.status}` };

    await this.ledger.postIn(tx, {
      idempotencyKey: `psp-capture:${payment.id}`,
      currency: payment.currency,
      description: `Encaissement ${payment.providerReference}`,
      reference: payment.orderId,
      postings: [
        { account: "PSP_CLEARING", side: "DEBIT", amount: payment.amount },
        { account: "CUSTOMER_FUNDS_HELD", side: "CREDIT", amount: payment.amount, ownerId: payment.orderId },
      ],
    });
    await tx.query(`UPDATE payments SET status = $2, captured_amount = $3, last_success_sequence = $4 WHERE id = $1`, [payment.id, next, payment.amount, event.sequence]);

    const effects: Effect[] = [{ type: "PAYMENT_CONFIRMED", orderId: payment.orderId, paymentId: payment.id, providerReference: payment.providerReference }];
    if (wasExpired) {
      await this.anomaly(tx, "LATE_SUCCESS_AFTER_EXPIRY", "Paiement réussi après expiration : rembourser ou rétablir la commande", payment, event);
    }
    const pending = await this.deferredIn(tx, payment.providerReference);
    for (const deferred of pending.sort((a, b) => a.sequence - b.sequence)) {
      const o = await this.apply(tx, deferred);
      if (o.status === "APPLIED") effects.push(...o.effects);
    }
    await tx.query(`UPDATE provider_events SET status = 'PROCESSED' WHERE status = 'DEFERRED' AND payload->>'providerReference' = $1`, [payment.providerReference]);
    return { status: "APPLIED", effects };
  }

  private async onFailed(tx: Db, payment: Payment, event: ProviderEvent): Promise<WebhookOutcome> {
    if (wasCaptured(payment.status)) {
      if (payment.lastSuccessSequence !== null && event.sequence < payment.lastSuccessSequence) {
        return { status: "IGNORED", reason: "Échec périmé (séquence antérieure au succès)" };
      }
      return this.anomaly(tx, "CONFLICTING_EVENT", "Échec reçu après un succès enregistré", payment, event);
    }
    return this.failIn(tx, payment);
  }

  private async failIn(tx: Db, payment: Payment): Promise<WebhookOutcome> {
    const next = nextPaymentState(payment.status, "FAIL");
    if (!next) return { status: "IGNORED", reason: `Échec sans effet depuis ${payment.status}` };
    await tx.query(`UPDATE payments SET status = $2 WHERE id = $1`, [payment.id, next]);
    return { status: "APPLIED", effects: [{ type: "PAYMENT_FAILED", orderId: payment.orderId, paymentId: payment.id }] };
  }

  private async onRefunded(tx: Db, payment: Payment, event: ProviderEvent): Promise<WebhookOutcome> {
    if (!wasCaptured(payment.status)) {
      await tx.query(`UPDATE provider_events SET status = 'DEFERRED' WHERE provider = $1 AND provider_event_id = $2`, [this.provider.id, event.providerEventId]);
      return { status: "DEFERRED" };
    }
    if (event.amount <= 0) return this.anomaly(tx, "AMOUNT_MISMATCH", "Montant de remboursement nul", payment, event);
    if (payment.refundedAmount + event.amount > payment.amount) {
      return this.anomaly(tx, "REFUND_EXCEEDS_PAYMENT", `Remboursements cumulés ${payment.refundedAmount + event.amount} > paiement ${payment.amount}`, payment, event);
    }
    const held = await this.ledger.balanceIn(tx, "CUSTOMER_FUNDS_HELD", payment.orderId, payment.currency);
    if (held < event.amount) {
      return this.anomaly(tx, "REFUND_AFTER_RELEASE", `Fonds en attente ${held} < remboursement ${event.amount} : inversion commission/vendeur requise`, payment, event);
    }
    await this.ledger.postIn(tx, {
      idempotencyKey: `psp-refund:${event.providerEventId}`,
      currency: payment.currency,
      description: `Remboursement ${payment.providerReference}`,
      reference: payment.orderId,
      postings: [
        { account: "CUSTOMER_FUNDS_HELD", side: "DEBIT", amount: event.amount, ownerId: payment.orderId },
        { account: "PSP_CLEARING", side: "CREDIT", amount: event.amount },
      ],
    });
    const refunded = payment.refundedAmount + event.amount;
    const full = refunded === payment.amount;
    const next = nextPaymentState(payment.status, full ? "REFUND_FULL" : "REFUND_PARTIAL") ?? payment.status;
    await tx.query(`UPDATE payments SET status = $2, refunded_amount = refunded_amount + $3 WHERE id = $1`, [payment.id, next, event.amount]);
    return { status: "APPLIED", effects: [{ type: "REFUND_RECORDED", orderId: payment.orderId, paymentId: payment.id, amount: event.amount }] };
  }

  private async onDisputed(tx: Db, payment: Payment, event: ProviderEvent): Promise<WebhookOutcome> {
    if (!wasCaptured(payment.status)) {
      await tx.query(`UPDATE provider_events SET status = 'DEFERRED' WHERE provider = $1 AND provider_event_id = $2`, [this.provider.id, event.providerEventId]);
      return { status: "DEFERRED" };
    }
    const next = nextPaymentState(payment.status, "DISPUTE");
    if (next) await tx.query(`UPDATE payments SET status = $2 WHERE id = $1`, [payment.id, next]);
    return this.anomaly(tx, "DISPUTE_OPENED", "Contestation ouverte chez le prestataire : décision humaine requise", payment, event);
  }

  private async anomaly(tx: Db, kind: AnomalyKind, detail: string, payment: Payment | undefined, event: ProviderEvent): Promise<WebhookOutcome> {
    const anomaly: Anomaly = {
      id: `anomaly_${randomUUID()}`,
      kind,
      detail,
      status: "OPEN",
      providerEventId: event.providerEventId,
      ...(payment ? { paymentId: payment.id } : {}),
    };
    await tx.query(
      `INSERT INTO payment_anomalies (id, kind, payment_id, provider_event_id, detail) VALUES ($1,$2,$3,$4,$5)`,
      [anomaly.id, kind, anomaly.paymentId ?? null, anomaly.providerEventId ?? null, detail],
    );
    return { status: "ANOMALY", anomaly };
  }
}
