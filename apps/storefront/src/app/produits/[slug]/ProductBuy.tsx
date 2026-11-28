"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { Product } from "@nakul/api-client";
import { useApi } from "@nakul/ui";
import { useCart } from "@/cart";
import { FavoriteButton } from "@/components/FavoriteButton";
import { track } from "@/lib/analytics";
import { Alert, Badge, Button, ButtonLink, Price, QuantityStepper } from "@/ui";

/**
 * Îlot interactif. Le HTML initial (serveur) contient déjà prix et disponibilité pour le SEO ; ici on RELIT l'API en direct
 * pour que l'achat se fasse sur le prix et le stock réels, même si la page en cache a quelques secondes de retard.
 * Le serveur recalcule tout de toute façon à la commande : ce composant n'affiche que ce que l'API répond.
 */
export function ProductBuy({ initial }: { initial: Product }) {
  const api = useApi();
  const cart = useCart();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [barVisible, setBarVisible] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const live = useQuery({ queryKey: ["product-live", initial.slug], queryFn: () => api.product(initial.slug), initialData: initial, staleTime: 0, refetchOnMount: "always" });
  const p = live.data;
  const max = Math.min(20, p.available);
  const inCart = cart.items.find((i) => i.productId === p.id)?.quantity ?? 0;

  // La barre d'achat fixe (mobile) n'apparaît que lorsque le bouton principal est sorti de l'écran : elle ne masque rien d'utile.
  useEffect(() => {
    const el = anchor.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setBarVisible(!!e && !e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const add = () => {
    cart.add(p.id, qty, p.priceMinor);
    setAdded(true);
    track("add_to_cart", { currency: p.currency, value: p.priceMinor * qty, items: [{ item_id: p.id, item_name: p.title, item_category: p.category, quantity: qty, price: p.priceMinor }] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span data-testid="live-price"><Price amount={p.priceMinor} currency={p.currency} size="lg" /></span>
        {p.available === 0 ? <Badge tone="danger">Rupture de stock</Badge> : p.available <= 3 ? <Badge tone="warning">Plus que {p.available} en stock</Badge> : <Badge tone="success">En stock</Badge>}
      </div>
      <p className="text-sm text-ink-mute">Prix en FCFA, livraison en sus : les frais exacts sont affichés dans le panier avant le paiement.</p>

      {p.available > 0 ? (
        <div ref={anchor} className="flex flex-wrap items-center gap-3">
          <QuantityStepper value={qty} max={max} onChange={setQty} label={`Quantité de ${p.title}`} />
          <Button size="lg" onClick={add} className="flex-1 sm:flex-none">Ajouter au panier</Button>
          <FavoriteButton productId={p.id} title={p.title} className="!h-12 !w-12 border border-line-strong !bg-white" />
        </div>
      ) : (
        <div ref={anchor}><Alert tone="warning">Ce produit n'est plus disponible pour le moment. <Link className="font-semibold underline" href={`/categories/${p.categorySlug}`}>Voir les produits similaires</Link></Alert></div>
      )}
      {inCart > 0 && !added && <p className="text-sm text-ink-soft">{inCart} déjà dans votre panier.</p>}
      <div aria-live="polite">{added && <Alert tone="success" title="Ajouté au panier"><Link className="font-semibold underline" href="/panier">Voir le panier</Link> ou continuer vos achats.</Alert>}</div>

      {barVisible && p.available > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden" role="region" aria-label="Achat rapide">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="min-w-0"><p className="truncate text-xs text-ink-mute">{p.title}</p><Price amount={p.priceMinor} currency={p.currency} size="sm" /></div>
            <Button onClick={add}>Ajouter au panier</Button>
          </div>
        </div>
      )}
      {p.available > 0 && inCart > 0 && <ButtonLink href="/panier" variant="secondary" className="w-full sm:w-auto">Voir le panier ({inCart})</ButtonLink>}
    </div>
  );
}
