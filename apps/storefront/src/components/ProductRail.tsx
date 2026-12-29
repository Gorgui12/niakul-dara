"use client";

import { useEffect, useRef, useState } from "react";
import type { Product } from "@nakul/api-client";
import { cx } from "@/ui";
import { ProductCard } from "./ProductCard";

function scrollRail(el: HTMLUListElement | null, delta: number) {
  if (!el) return;
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollBy({ left: delta, behavior: reduced ? "auto" : "smooth" });
}

/** Rail horizontal interactif de produits réels : molette tactile, glisser, clavier et flèches Précédent/Suivant. */
export function ProductRail({ items, label, className }: { items: Product[]; label: string; className?: string }) {
  const ref = useRef<HTMLUListElement | null>(null);
  const [bounds, setBounds] = useState({ left: false, right: true });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => setBounds({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      el.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [items.length]);

  const arrow = (dir: -1 | 1) => {
    const el = ref.current;
    if (el) scrollRail(el, dir * Math.max(260, Math.round(el.clientWidth * 0.8)));
  };

  const btn = "grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-white text-ocean-800 shadow-sm transition hover:bg-teranga hover:text-ink disabled:cursor-not-allowed disabled:bg-mist-deep disabled:text-ink-mute disabled:opacity-60";

  return (
    <div className={cx("w-full max-w-full", className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-mute">Glissez ou parcourez aux flèches</p>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} aria-label={`Faire défiler « ${label} » vers la gauche`} disabled={!bounds.left} onClick={() => arrow(-1)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d="m14 6-6 6 6 6" /></svg>
          </button>
          <button type="button" className={btn} aria-label={`Faire défiler « ${label} » vers la droite`} disabled={!bounds.right} onClick={() => arrow(1)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d="m10 6 6 6-6 6" /></svg>
          </button>
        </div>
      </div>
      <ul
        ref={ref}
        tabIndex={0}
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") { e.preventDefault(); arrow(1); }
          if (e.key === "ArrowLeft") { e.preventDefault(); arrow(-1); }
        }}
        className="flex max-w-full snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-1 pb-3 sm:gap-4"
      >
        {items.map((p) => <li key={p.id} className="w-[228px] shrink-0 snap-start sm:w-[262px]"><ProductCard p={p} /></li>)}
      </ul>
    </div>
  );
}
