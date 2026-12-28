"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@nakul/api-client";
import { useApi } from "@nakul/ui";
import { useCart } from "@/cart";
import { track } from "@/lib/analytics";
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, Loading, Price, ProductVisual, QuantityStepper } from "@/ui";

export function CartPage() {
  const api = useApi();
  const cart = useCart();
  const items = cart.items;
  // La requête ne dépend que des identifiants et quantités : prix, stock et totaux sont recalculés par le serveur.
  const q = useQuery({ queryKey: ["quote", items.map((i) => [i.productId, i.quantity])], queryFn: () => api.quote(items.map((i) => ({ productId: i.productId, quantity: i.quantity }))), enabled: items.length > 0, retry: false, placeholderData: (prev) => prev });

  if (items.length === 0) return <EmptyState title="Votre panier est vide" action={<ButtonLink href="/categories">Parcourir les catégories</ButtonLink>}>Ajoutez un produit depuis sa fiche : le prix et la livraison s'afficheront ici avant tout paiement.</EmptyState>;
  if (q.isLoading) return <Loading label="Calcul du panier…" />;
  if (q.error instanceof ApiError && q.error.code === "NOT_FOUND") {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <Alert tone="warning" title="Un produit n'est plus en vente">{q.error.message}. Videz le panier puis ajoutez de nouveau les produits souhaités.</Alert>
        <Button variant="secondary" onClick={cart.clear}>Vider le panier</Button>
      </div>
    );
  }
  if (q.isError) return <ErrorState title="Impossible de calculer le panier" error={q.error} onRetry={() => void q.refetch()} />;
  const quote = q.data!;
  const seen = new Map(items.map((i) => [i.productId, i.seenMinor]));

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      <section aria-label="Articles du panier">
        <h1 className="mb-4 font-display text-step-2 font-bold">Panier</h1>
        <ul className="space-y-3">
          {quote.lines.map((l) => {
            const was = seen.get(l.id);
            const changed = was !== undefined && was !== l.priceMinor;
            return (
              <li key={l.id}>
                <Card className="space-y-3">
                  <div className="flex gap-3 sm:gap-4">
                    <ProductVisual title={l.title} icon={l.categoryIcon} imageUrl={l.images?.[0]?.url ?? null} alt={l.images?.[0]?.alt} className="!aspect-square w-20 shrink-0 sm:w-28" width={224} sizes="112px" />
                    <div className="min-w-0 flex-1">
                      <Link href={`/produits/${l.slug}`} className="font-display font-semibold text-ink no-underline hover:text-ocean-700">{l.title}</Link>
                      <p className="text-xs text-ink-mute">{l.store.name} · {l.store.city}</p>
                      <p className="mt-1 text-sm text-ink-soft"><Price amount={l.priceMinor} currency={l.currency} size="sm" /> l'unité</p>
                    </div>
                    <p className="text-right"><Price amount={l.lineMinor} currency={l.currency} size="md" /></p>
                  </div>
                  {l.problem && <Alert tone="danger">{l.problem}</Alert>}
                  {changed && (
                    <Alert tone="warning" title="Le prix a changé depuis votre ajout">
                      Il était de <Price amount={was!} currency={l.currency} size="sm" />, il est maintenant de <Price amount={l.priceMinor} currency={l.currency} size="sm" />. Le montant facturé est toujours celui du serveur au moment du paiement.
                      <button type="button" className="ml-2 font-semibold underline" onClick={() => cart.acknowledgePrice(l.id, l.priceMinor)}>J'ai compris</button>
                    </Alert>
                  )}
                  <div className="flex items-center justify-between gap-3">
                    <QuantityStepper value={l.quantity} max={Math.max(1, Math.min(20, l.available))} onChange={(n) => cart.setQuantity(l.id, n)} label={`Quantité de ${l.title}`} />
                    <button type="button" className="min-h-11 px-2 text-sm font-semibold text-bad hover:underline" aria-label={`Retirer ${l.title} du panier`} onClick={() => { cart.remove(l.id); track("remove_from_cart", { items: [{ item_id: l.id, item_name: l.title, quantity: l.quantity }] }); }}>Retirer</button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </section>
      <aside aria-label="Récapitulatif" className="lg:sticky lg:top-32 lg:self-start">
        <Card className="space-y-3">
          <h2 className="font-display text-step-1 font-bold">Récapitulatif</h2>
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-ink-soft">Sous-total</dt><dd className="font-semibold">{fmt(quote.subtotalMinor, quote.currency)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-soft">Livraison</dt><dd className="font-semibold">{fmt(quote.deliveryMinor, quote.currency)}</dd></div>
            <div className="flex items-baseline justify-between border-t border-line pt-3"><dt className="font-semibold">Total</dt><dd data-testid="cart-total" aria-live="polite" className="font-display text-step-1 font-bold">{fmt(quote.totalMinor, quote.currency)}</dd></div>
          </dl>
          <p className="text-xs text-ink-mute">Frais de livraison forfaitaires par colis (un colis par vendeur), calculés par le serveur. Prix et disponibilité sont revérifiés au moment de la commande.</p>
          {quote.valid ? <ButtonLink href="/commande" size="lg" className="w-full">Passer la commande</ButtonLink> : <Button size="lg" className="w-full" disabled>Corrigez les articles indisponibles</Button>}
          <Link href="/categories" className="block text-center text-sm font-semibold text-ocean-700">Continuer mes achats</Link>
        </Card>
      </aside>
    </div>
  );
}

const fmt = (n: number, cur: string) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ")} ${cur === "XOF" ? "FCFA" : cur}`;
