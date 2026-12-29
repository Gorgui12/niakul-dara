"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "@/ui";

interface MarqueeProps {
  children: ReactNode;
  label: string;
  direction?: "left" | "right";
  durationSec?: number;
  gapRem?: number;
  className?: string;
  viewClassName?: string;
  paused?: boolean;
}

/**
 * Bande horizontale défilante infinie de textes/puces NON interactifs.
 * - Le second jeu de puces est `aria-hidden` (aucune lecture doublon, aucun focus dupliqué).
 * - Bouton Pause/Lecture dédié (WCAG 2.2.2) ; pause aussi au survol du pointeur.
 * - `prefers-reduced-motion` : arrêt total du déplacement et bande consultable manuellement (CSS).
 */
export function Marquee({ children, label, direction = "left", durationSec = 38, gapRem = 1, className, viewClassName, paused: initialPaused = false }: MarqueeProps) {
  const [paused, setPaused] = useState(initialPaused);
  const style = { "--marquee-duration": `${durationSec}s`, "--marquee-gap": `${gapRem}rem` } as CSSProperties;

  return (
    <div className={cx("marquee-shell", className)} data-marquee={label} data-paused={paused ? "true" : "false"}>
      <div role="group" aria-label={label} className={cx("marquee-viewport", viewClassName)}>
        <div className="marquee-track" data-direction={direction} style={style}>
          <div className="marquee-group">{children}</div>
          <div className="marquee-group" data-clone="true" aria-hidden="true">{children}</div>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center pr-2 pl-8 bg-gradient-to-l from-black/10 to-transparent sm:pr-3">
        <button
          type="button"
          aria-pressed={paused}
          aria-label={paused ? `Relancer le défilement : ${label}` : `Mettre en pause : ${label}`}
          onClick={() => setPaused((p) => !p)}
          className="marquee-pause-btn pointer-events-auto inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full border border-line bg-white px-2.5 text-xs font-bold text-ink shadow-sm hover:bg-teranga-light"
        >
          {paused ? (
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden focusable="false"><path d="M2.5 1.5v9l8-4.5z" fill="currentColor" /></svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden focusable="false"><rect x="2" y="2" width="3" height="8" rx="0.8" fill="currentColor" /><rect x="7" y="2" width="3" height="8" rx="0.8" fill="currentColor" /></svg>
          )}
          <span className="hidden sm:inline">{paused ? "Lecture" : "Pause"}</span>
        </button>
      </div>
    </div>
  );
}
