"use client";

import { useQuery } from "@tanstack/react-query";
import { useApi } from "@nakul/ui";
import { ProductGrid } from "@/components/ProductCard";
import { useFavorites } from "@/favorites";
import { Alert, ButtonLink, EmptyState, ErrorState, Loading } from "@/ui";

/** Les favoris sont des identifiants gardés sur cet appareil ; prix et stock sont relus sur le serveur (via le calcul de panier, qui n'écrit rien). */
export function FavoritesPage() {
  const api = useApi();
  const fav = useFavorites();
  const q = useQuery({ queryKey: ["favorites", fav.ids], queryFn: () => api.quote(fav.ids.map((productId) => ({ productId, quantity: 1 }))), enabled: fav.ids.length > 0, retry: false });
  return (
    <div>
      <h1 className="mb-2 font-display text-step-2 font-bold">Mes favoris</h1>
      <p className="mb-6 text-sm text-ink-soft">Enregistrés sur cet appareil uniquement : ils ne suivent pas votre compte sur un autre téléphone ou ordinateur.</p>
      {fav.ids.length === 0 ? (
        <EmptyState title="Aucun favori" action={<ButtonLink href="/categories">Parcourir les catégories</ButtonLink>}>Touchez le cœur d'un produit pour le retrouver ici.</EmptyState>
      ) : q.isLoading ? <Loading /> : q.isError ? (
        <div className="space-y-4">
          <Alert tone="warning" title="Certains favoris ne sont plus en vente">Retirez-les un par un ci-dessous, ou videz la liste.</Alert>
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          <ul className="space-y-2">{fav.ids.map((id) => <li key={id} className="flex items-center justify-between rounded-ctl border border-line bg-white p-3 text-sm"><code>{id}</code><button className="font-semibold text-bad" onClick={() => fav.remove(id)}>Retirer</button></li>)}</ul>
        </div>
      ) : <ProductGrid items={q.data!.lines} />}
    </div>
  );
}
