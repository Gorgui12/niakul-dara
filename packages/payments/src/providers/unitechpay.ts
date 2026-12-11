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

/**
 * Adaptateur UnitechPay — agrégateur Mobile Money sénégalais (Wave, Orange Money).
 *
 * Porté depuis `gaming-marketplace-full` puis adapté à l'interface de ÑAKUL DARA :
 * - `initiatePayment` crée une demande Wave et renvoie l'URL de paiement ;
 * - `verifyAndParse` vérifie la signature HMAC-SHA256 du webhook et la traduit en `ProviderEvent` ;
 * - `fetchStatus` interroge la liste des transactions (filet de sécurité si le webhook se perd).
 *
 * Particularités à garder en tête (non documentées / à revérifier en sandbox) :
 * - UnitechPay identifie la transaction par SON `transaction_id`, pas par notre référence interne.
 *   L'initiation rattache donc ce `transaction_id` au paiement (cf. `PaymentService.bindInitiation`),
 *   et c'est lui qui sert de référence dans les notifications.
 * - La chaîne signée est `event|reference|amount|status|signed_at` : le montant est couvert (donc fiable),
 *   mais pas le `transaction_id`. On s'appuie sur la signature HMAC (liée au corps) comme authentification ;
 *   `fetchStatus` confirme en plus l'état réel avant d'expirer un paiement.
 * - Les libellés de `status` renvoyés par `?action=transactions` ne sont pas spécifiés dans la doc fournie :
 *   `mapStatus` tolère completed/success et pending/processing.
 */

export interface UnitechPayOptions {
  /** Clé API (aussi utilisée pour signer/vérifier les webhooks). */
  apiKey: string;
  /** URL de base de l'API UnitechPay (ex. https://api.unitech.sn/api.php). */
  baseUrl: string;
  /** Devise par défaut si le prestataire ne la renvoie pas (Sénégal : XOF). */
  currency?: string;
  /** Injecté pour les tests ; par défaut `fetch` global. */
  fetchImpl?: typeof fetch;
}

interface UnitechCreateResponse {
  success?: boolean;
  data?: { transaction_id?: string | number; payment_url?: string };
}

interface TransactionRow {
  transaction_id?: string | number;
  id?: string | number;
  status?: string;
  amount?: string | number;
  currency?: string;
}

interface TransactionsResponse {
  data?: TransactionRow[] | { transactions?: TransactionRow[] };
}

function mapStatus(status: string | undefined): "PENDING" | "SUCCEEDED" | "FAILED" {
  if (status === "completed" || status === "success") return "SUCCEEDED";
  if (status === "pending" || status === "processing") return "PENDING";
  return "FAILED";
}

function amountOf(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export class UnitechPayProvider implements PaymentProvider, PaymentInitiator {
  readonly id = "unitechpay";
  /** L'authentification des notifications est un HMAC lié aux champs (statique par secret mais couvre le corps). */
  readonly requiresApiConfirmation = false;
  private readonly currency: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: UnitechPayOptions) {
    this.currency = options.currency ?? "XOF";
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
    if (!res.ok) {
      throw new Error(`UnitechPay HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new Error("Réponse UnitechPay non-JSON");
    }
  }

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    if (!input.customer.phone) {
      throw new Error("Numéro de téléphone requis pour le paiement Wave/Orange Money");
    }
    const cleanPhone = input.customer.phone.replace(/[\s\-()]/g, "");

    const payload = (await this.request("?action=create_wave_payment", {
      method: "POST",
      body: JSON.stringify({
        amount: input.amount,
        currency: input.currency,
        customer_number: cleanPhone,
        description: input.description,
        callback_success: input.returnUrl,
        callback_cancel: input.returnUrl,
      }),
    })) as UnitechCreateResponse;

    if (payload.success === false || !payload.data?.transaction_id || !payload.data?.payment_url) {
      throw new Error("Réponse UnitechPay invalide (transaction_id ou payment_url manquant)");
    }

    return {
      paymentUrl: payload.data.payment_url,
      providerTransactionId: String(payload.data.transaction_id),
    };
  }

  verifyAndParse(rawBody: string, _signature: string | undefined): ProviderEvent {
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

    const event = typeof data["event"] === "string" ? data["event"] : "";
    const transactionId = data["transaction_id"];
    const signature = typeof data["signature"] === "string" ? data["signature"] : "";
    if (
      !event ||
      transactionId === undefined ||
      transactionId === null ||
      transactionId === "" ||
      !signature
    ) {
      throw new ProviderError("MALFORMED_EVENT", "Notification UnitechPay incomplète");
    }

    // Chaîne canonique signée (méthode 2 de la doc UnitechPay) : champs séparés par « | ».
    const signed = `${event}|${data["reference"] ?? ""}|${data["amount"] ?? ""}|${data["status"] ?? ""}|${data["signed_at"] ?? ""}`;
    const expected = createHmac("sha256", this.options.apiKey).update(signed).digest("hex");
    const expectedBuf = Buffer.from(expected, "hex");
    const givenBuf = Buffer.from(signature, "hex");
    const valid = givenBuf.length === expectedBuf.length && timingSafeEqual(givenBuf, expectedBuf);
    if (!valid) throw new ProviderError("INVALID_SIGNATURE", "Signature UnitechPay invalide");

    let type: ProviderEventType;
    if (event === "payment_completed") type = "payment.succeeded";
    else if (event === "payment_failed" || event === "payment_expired") type = "payment.failed";
    else throw new ProviderError("MALFORMED_EVENT", `Événement UnitechPay non géré : ${event}`);

    // Le montant fait partie de la chaîne signée : fiable. Absent (surtout sur un échec) → 0, ce qui
    // déclenchera une anomalie de montant côté succès plutôt qu'une confirmation erronée.
    const amount = amountOf(data["amount"]) ?? 0;
    const signedAtRaw = data["signed_at"] ?? data["timestamp"];
    const signedAt = typeof signedAtRaw === "number" ? signedAtRaw : Number(signedAtRaw);
    const sequence = Number.isFinite(signedAt) && Number.isInteger(signedAt) ? signedAt : 0;
    const occurredAt =
      Number.isFinite(signedAt) && signedAt > 0
        ? new Date(signedAt * 1000).toISOString()
        : new Date(0).toISOString();

    return {
      providerEventId: `${String(transactionId)}-${event}`,
      type,
      providerReference: String(transactionId),
      amount,
      currency: this.currency,
      sequence,
      occurredAt,
    };
  }

  async fetchStatus(providerReference: string): Promise<ProviderStatus> {
    // Aucune exception ne doit remonter : le service appelle cette méthode sans try/catch. Un échec réseau
    // n'est PAS un échec de paiement, on renvoie PENDING pour ne jamais expirer/annuler à tort.
    let payload: TransactionsResponse;
    try {
      payload = (await this.request("?action=transactions")) as TransactionsResponse;
    } catch {
      return { state: "PENDING" };
    }

    const list = Array.isArray(payload.data)
      ? payload.data
      : (payload.data?.transactions ?? []);
    const found = list.find((row) => {
      const id = row.transaction_id ?? row.id;
      return id !== undefined && String(id) === providerReference;
    });
    if (!found) return { state: "PENDING" };

    const state = mapStatus(found.status);
    if (state === "FAILED") return { state: "FAILED" };
    if (state === "PENDING") return { state: "PENDING" };

    // Succès : on n'expose le montant que s'il est réellement renvoyé (sinon on ne peut pas confirmer sans deviner).
    const amount = amountOf(found.amount);
    if (amount === null) return { state: "PENDING" };
    const currency = typeof found.currency === "string" && found.currency ? found.currency : this.currency;
    return { state: "SUCCEEDED", amount, currency };
  }
}
