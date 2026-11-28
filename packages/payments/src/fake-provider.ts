import {
  type PaymentProvider,
  type ProviderEvent,
  type ProviderStatus,
  hmacHex,
  parseProviderEvent,
  ProviderError,
  signatureMatches,
} from "./provider.js";

/**
 * Faux prestataire HMAC pour les tests et le développement local.
 * Ne représente AUCUN vrai prestataire : le choix du PSP reste une décision ouverte.
 */
export class FakeProvider implements PaymentProvider {
  readonly id = "fake";
  private readonly statuses = new Map<string, ProviderStatus>();

  constructor(
    private readonly secret = "test-secret",
    readonly requiresApiConfirmation = false,
  ) {}

  verifyAndParse(rawBody: string, signature: string | undefined): ProviderEvent {
    if (!signatureMatches(this.secret, rawBody, signature)) {
      throw new ProviderError("INVALID_SIGNATURE", "Signature invalide");
    }
    return parseProviderEvent(rawBody);
  }

  async fetchStatus(providerReference: string): Promise<ProviderStatus> {
    return this.statuses.get(providerReference) ?? { state: "PENDING" };
  }

  /** Aide de test : définit ce que le prestataire répondra à une interrogation active. */
  setStatus(providerReference: string, status: ProviderStatus): void {
    this.statuses.set(providerReference, status);
  }

  /** Aide de test : produit un corps brut signé comme le ferait le prestataire. */
  signedWebhook(event: ProviderEvent): { body: string; signature: string } {
    const body = JSON.stringify(event);
    return { body, signature: hmacHex(this.secret, body) };
  }

  /** Aide de test : signe un corps brut arbitraire (pour tester les corps mal formés mais bien signés). */
  signRaw(body: string): string {
    return hmacHex(this.secret, body);
  }
}
