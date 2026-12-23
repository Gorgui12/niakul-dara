import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type InitiatePaymentInput,
  type InitiatePaymentResult,
  type PaymentInitiator,
  type PaymentProvider,
  type ProviderEvent,
  type ProviderEventType,
  type ProviderStatus,
  ProviderError,
} from "../provider.js";

export const UNITECHPAY_DEFAULT_BASE_URL = "https://api.unitech.sn/api";

export type UnitechPayMode = "checkout" | "direct";
export type UnitechPayFeesPayer = "merchant" | "customer";

export interface UnitechPayOptions {
  apiKey: string;
  baseUrl: string;
  currency?: string;
  mode?: UnitechPayMode;
  feesPayer?: UnitechPayFeesPayer;
  country?: string;
  countries?: string[];
  fetchImpl?: typeof fetch;
}

interface CheckoutCreateResponse {
  success?: boolean;
  message?: string;
  data?: {
    checkout_id?: string;
    checkout_url?: string;
    status?: string;
    amount?: number;
    currency?: string;
    order_reference?: string;
    fees_payer?: string;
    expires_at?: string;
    sandbox?: boolean;
  };
}

interface CheckoutStatusResponse {
  success?: boolean;
  message?: string;
  data?: {
    checkout_id?: string;
    status?: string;
    amount?: number;
    order_amount?: number;
    customer_fee?: number;
    currency?: string;
    order_reference?: string;
    transaction_reference?: string;
  };
}

interface DirectCreateResponse {
  success?: boolean;
  message?: string;
  data?: { transaction_id?: string | number; payment_url?: string };
}

interface TransactionRow {
  transaction_id?: string | number;
  id?: string | number;
  reference?: string;
  status?: string;
  amount?: string | number;
  currency?: string;
}

interface TransactionsResponse {
  data?: TransactionRow[] | { transactions?: TransactionRow[] };
}

function amountOf(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function mapStatus(status: string | undefined): "PENDING" | "SUCCEEDED" | "FAILED" {
  const s = String(status ?? "").toLowerCase();
  if (s === "completed" || s === "success" || s === "succeeded") return "SUCCEEDED";
  if (s === "failed" || s === "expired" || s === "cancelled" || s === "canceled") return "FAILED";
  return "PENDING";
}

function hmacHex(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

function equalsHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(given, "hex");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export class UnitechPayProvider implements PaymentProvider, PaymentInitiator {
  readonly id = "unitechpay";
  readonly requiresApiConfirmation = true;
  private readonly currency: string;
  private readonly mode: UnitechPayMode;
  private readonly feesPayer: UnitechPayFeesPayer;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: UnitechPayOptions) {
    this.currency = options.currency ?? "XOF";
    this.mode = options.mode ?? "checkout";
    this.feesPayer = options.feesPayer ?? "merchant";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const res = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`UnitechPay HTTP ${res.status}: ${body.slice(0, 200)}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error("Réponse UnitechPay non-JSON");
    }
    if (parsed !== null && typeof parsed === "object" && (parsed as { success?: boolean }).success === false) {
      throw new Error((parsed as { message?: string }).message || "Erreur UnitechPay");
    }
    return parsed;
  }

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    if (this.mode === "direct") return this.initiateDirect(input);
    return this.initiateCheckout(input);
  }

  private async initiateCheckout(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    const payload: Record<string, unknown> = {
      amount: input.amount,
      order_reference: input.reference,
      description: input.description.slice(0, 160),
      success_url: input.returnUrl,
      cancel_url: input.returnUrl,
      fees_payer: this.feesPayer,
      ...(input.customer.name ? { customer_name: input.customer.name } : {}),
      ...(input.customer.email ? { customer_email: input.customer.email } : {}),
      ...(input.customer.phone ? { customer_phone: input.customer.phone.replace(/[\s\-()]/g, "") } : {}),
      ...(this.options.country ? { country: this.options.country } : {}),
      ...(this.options.countries?.length ? { countries: this.options.countries } : {}),
    };
    const response = (await this.request("?action=create_checkout", {
      method: "POST",
      body: JSON.stringify(payload),
    })) as CheckoutCreateResponse;
    const checkoutId = response.data?.checkout_id;
    const checkoutUrl = response.data?.checkout_url;
    if (!checkoutId || !checkoutUrl) throw new Error("Réponse UnitechPay invalide (checkout_id ou checkout_url manquant)");
    return { paymentUrl: checkoutUrl, providerTransactionId: String(checkoutId) };
  }

  private async initiateDirect(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    if (!input.customer.phone) throw new Error("Numéro de téléphone requis pour le paiement Wave");
    const payload = (await this.request("?action=create_wave_payment", {
      method: "POST",
      body: JSON.stringify({
        amount: input.amount,
        customer_number: input.customer.phone.replace(/[\s\-()]/g, ""),
        description: input.description,
        callback_success: input.returnUrl,
        callback_cancel: input.returnUrl,
      }),
    })) as DirectCreateResponse;
    const transactionId = payload.data?.transaction_id;
    const paymentUrl = payload.data?.payment_url;
    if (transactionId === undefined || transactionId === null || !paymentUrl) {
      throw new Error("Réponse UnitechPay invalide (transaction_id ou payment_url manquant)");
    }
    return { paymentUrl, providerTransactionId: String(transactionId) };
  }

  async configureWebhook(webhookUrl: string, events?: string[]): Promise<void> {
    await this.request("?action=configure_webhook", {
      method: "POST",
      body: JSON.stringify({ webhook_url: webhookUrl, ...(events?.length ? { events } : {}) }),
    });
  }

  private verifySignature(rawBody: string, headerSignature: string | undefined, data: Record<string, unknown>): number {
    const scalar = (v: unknown): string | null =>
      v !== undefined && v !== null && typeof v !== "object" ? String(v) : null;

    if (headerSignature && equalsHex(hmacHex(this.options.apiKey, rawBody), headerSignature)) {
      return amountOf(data["order_amount"]) ?? amountOf(data["amount"]) ?? 0;
    }

    const bodySignature = typeof data["signature"] === "string" ? data["signature"] : "";
    if (!bodySignature) throw new ProviderError("INVALID_SIGNATURE", "Signature UnitechPay absente");

    const event = String(data["event"] ?? "");
    const status = String(data["status"] ?? "");
    const signedAt = String(data["signed_at"] ?? "");
    const refs = [scalar(data["reference"]), scalar(data["transaction_reference"]), scalar(data["checkout_id"]), scalar(data["order_reference"])]
      .filter((v): v is string => v !== null);
    if (refs.length === 0) refs.push("");
    const amounts: Array<{ field: "amount" | "order_amount"; value: string }> = [];
    const amount = scalar(data["amount"]);
    const orderAmount = scalar(data["order_amount"]);
    if (amount !== null) amounts.push({ field: "amount", value: amount });
    if (orderAmount !== null && (amount === null || data["fees_payer"] === "customer")) {
      amounts.push({ field: "order_amount", value: orderAmount });
    }
    if (amounts.length === 0) amounts.push({ field: "amount", value: "" });

    for (const ref of new Set(refs)) {
      for (const candidate of amounts) {
        const canonical = `${event}|${ref}|${candidate.value}|${status}|${signedAt}`;
        if (equalsHex(hmacHex(this.options.apiKey, canonical), bodySignature)) {
          return amountOf(data[candidate.field]) ?? 0;
        }
      }
    }
    throw new ProviderError("INVALID_SIGNATURE", "Signature UnitechPay invalide");
  }

  verifyAndParse(rawBody: string, signature: string | undefined): ProviderEvent {
    let data: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ProviderError("MALFORMED_EVENT", "Corps JSON invalide");
      }
      data = parsed as Record<string, unknown>;
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError("MALFORMED_EVENT", "Corps JSON invalide");
    }

    const signedAmount = this.verifySignature(rawBody, signature, data);

    const event = typeof data["event"] === "string" ? data["event"] : "";
    const status = typeof data["status"] === "string" ? data["status"].toLowerCase() : "";
    const reference = String(data["checkout_id"] ?? data["transaction_id"] ?? data["transaction_reference"] ?? data["reference"] ?? "");
    if (!event || !reference) throw new ProviderError("MALFORMED_EVENT", "Notification UnitechPay incomplète");

    let type: ProviderEventType;
    if (event === "payment_updated" || event === "payment_completed") {
      if (status === "completed" || status === "success" || status === "succeeded") type = "payment.succeeded";
      else if (status === "failed" || status === "expired" || status === "cancelled" || status === "canceled") type = "payment.failed";
      else throw new ProviderError("MALFORMED_EVENT", `Statut UnitechPay non géré : ${status}`);
    } else if (event === "payment_failed" || event === "payment_expired") {
      type = "payment.failed";
    } else {
      throw new ProviderError("MALFORMED_EVENT", `Événement UnitechPay non géré : ${event}`);
    }

    const amount = signedAmount;
    const signedAtRaw = data["signed_at"] ?? data["timestamp"];
    const signedAt = typeof signedAtRaw === "number" ? signedAtRaw : Number(signedAtRaw);
    const sequence = Number.isFinite(signedAt) && Number.isInteger(signedAt) ? signedAt : 0;
    const occurredAt = Number.isFinite(signedAt) && signedAt > 0 ? new Date(signedAt * 1000).toISOString() : new Date(0).toISOString();

    return {
      providerEventId: `${reference}-${event}-${status}-${sequence}`,
      type,
      providerReference: reference,
      amount,
      currency: this.currency,
      sequence,
      occurredAt,
    };
  }

  async fetchStatus(providerReference: string): Promise<ProviderStatus> {
    if (this.mode === "checkout") {
      try {
        const response = (await this.request(`?action=checkout&checkout_id=${encodeURIComponent(providerReference)}`)) as CheckoutStatusResponse;
        const data = response.data;
        if (data && typeof data.status === "string") {
          const state = mapStatus(data.status);
          if (state === "FAILED") return { state: "FAILED" };
          if (state === "PENDING") return { state: "PENDING" };
          const amount = amountOf(data.order_amount) ?? amountOf(data.amount);
          if (amount === null) return { state: "PENDING" };
          const currency = typeof data.currency === "string" && data.currency ? data.currency : this.currency;
          return { state: "SUCCEEDED", amount, currency };
        }
      } catch {
        return await this.fetchTransactionStatus(providerReference);
      }
      return await this.fetchTransactionStatus(providerReference);
    }
    return await this.fetchTransactionStatus(providerReference);
  }

  private async fetchTransactionStatus(providerReference: string): Promise<ProviderStatus> {
    try {
      const response = (await this.request(`?action=transaction&reference=${encodeURIComponent(providerReference)}`)) as { data?: TransactionRow | TransactionRow[] };
      const rows = Array.isArray(response.data) ? response.data : response.data ? [response.data] : [];
      const found = rows.find((row) =>
        [row.transaction_id, row.id, row.reference].some((id) => id !== undefined && String(id) === providerReference),
      );
      if (found) return this.statusFromRow(found);
    } catch {
      return await this.fetchTransactionsStatus(providerReference);
    }
    return await this.fetchTransactionsStatus(providerReference);
  }

  private async fetchTransactionsStatus(providerReference: string): Promise<ProviderStatus> {
    try {
      const payload = (await this.request("?action=transactions")) as TransactionsResponse;
      const list = Array.isArray(payload.data) ? payload.data : (payload.data?.transactions ?? []);
      const found = list.find((row) => {
        const id = row.transaction_id ?? row.id;
        return id !== undefined && String(id) === providerReference;
      });
      if (found) return this.statusFromRow(found);
    } catch {
      return { state: "PENDING" };
    }
    return { state: "PENDING" };
  }

  private statusFromRow(row: TransactionRow): ProviderStatus {
    const state = mapStatus(row.status);
    if (state !== "SUCCEEDED") return { state };
    const amount = amountOf(row.amount);
    if (amount === null) return { state: "PENDING" };
    const currency = typeof row.currency === "string" && row.currency ? row.currency : this.currency;
    return { state: "SUCCEEDED", amount, currency };
  }
}
