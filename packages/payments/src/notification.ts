import { type PaymentProvider, type ProviderEvent, ProviderError } from "./provider.js";
import type { WebhookOutcome } from "./service.js";

export interface NotificationHandler {
  handleWebhook(rawBody: string, signature: string | undefined): WebhookOutcome | Promise<WebhookOutcome>;
  flagUnconfirmed(event: ProviderEvent, detail: string): WebhookOutcome | Promise<WebhookOutcome>;
}

/**
 * Point d'entrée recommandé pour toute notification de prestataire.
 *
 * - Prestataire à authentification forte (signature liée au corps) : traitement direct.
 * - Prestataire à authentification faible (`requiresApiConfirmation`, cas d'un secret statique) : la notification
 *   n'est qu'un SIGNAL. Elle n'est appliquée que si l'API du prestataire confirme le même état et le même montant.
 *   Remboursements et contestations ne sont pas vérifiables par ce moyen : ils partent en revue humaine.
 */
export async function receiveNotification(
  service: NotificationHandler,
  provider: PaymentProvider,
  rawBody: string,
  signature: string | undefined,
): Promise<WebhookOutcome> {
  if (!provider.requiresApiConfirmation) return service.handleWebhook(rawBody, signature);

  let event;
  try {
    event = provider.verifyAndParse(rawBody, signature);
  } catch (e) {
    if (e instanceof ProviderError) return { status: "REJECTED", code: e.code };
    throw e;
  }

  const status = await provider.fetchStatus(event.providerReference);
  if (event.type === "payment.succeeded") {
    const confirmed = status.state === "SUCCEEDED" && status.amount === event.amount && status.currency === event.currency;
    if (!confirmed) {
      return service.flagUnconfirmed(event, `Succès annoncé non confirmé par l'API du prestataire (état API : ${status.state})`);
    }
  } else if (event.type === "payment.failed") {
    if (status.state !== "FAILED") {
      return service.flagUnconfirmed(event, `Échec annoncé non confirmé par l'API du prestataire (état API : ${status.state})`);
    }
  } else {
    return service.flagUnconfirmed(event, `${event.type} non vérifiable par l'API : revue humaine requise`);
  }
  return service.handleWebhook(rawBody, signature);
}
