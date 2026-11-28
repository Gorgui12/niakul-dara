"use client";

import { useFavorites } from "@/favorites";
import { IconHeart } from "@/ui";

export function FavoriteButton({ productId, title, className = "" }: { productId: string; title: string; className?: string }) {
  const f = useFavorites();
  const on = f.has(productId);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Retirer ${title} des favoris` : `Ajouter ${title} aux favoris`}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); f.toggle(productId); }}
      className={`grid h-10 w-10 place-items-center rounded-full bg-white/90 text-ink-soft shadow-sm hover:text-bad ${on ? "!text-bad" : ""} ${className}`}
    >
      <IconHeart filled={on} />
    </button>
  );
}
