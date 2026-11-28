import { ButtonLink } from "@/ui";

/** Affiché quand l'API est injoignable : réponse utile pour l'utilisateur, jamais une page « vide » mise en cache comme valide. */
export function ServerError() {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-panel border border-bad/30 bg-bad-bg p-6 text-center">
      <p className="font-display text-step-1 font-semibold text-bad">Le catalogue est momentanément indisponible</p>
      <p className="mt-1 text-sm text-ink-soft">Votre panier est conservé. Réessayez dans quelques instants.</p>
      <ButtonLink href="/" variant="secondary" className="mt-4">Retour à l'accueil</ButtonLink>
    </div>
  );
}
