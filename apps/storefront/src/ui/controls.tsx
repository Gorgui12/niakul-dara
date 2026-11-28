"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "./kit";
import { IconClose } from "./icons";

/** Sélecteur de quantité : boutons ±, valeur annoncée aux lecteurs d'écran, bornes respectées. */
export function QuantityStepper({ value, min = 1, max, onChange, label = "Quantité", disabled }: { value: number; min?: number; max: number; onChange: (n: number) => void; label?: string; disabled?: boolean }) {
  const btn = "grid h-11 w-11 place-items-center text-lg font-semibold text-ink hover:bg-mist-deep disabled:text-ink-mute/50 disabled:hover:bg-transparent";
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-ctl border border-line-strong bg-white">
      <button type="button" className={btn} aria-label="Diminuer la quantité" disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output aria-live="polite" className="min-w-8 text-center font-semibold tabular-nums">{value}</output>
      <button type="button" className={btn} aria-label="Augmenter la quantité" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

/**
 * Tiroir accessible basé sur <dialog> : piège du focus et fermeture à Échap natifs, retour du focus à l'élément déclencheur,
 * défilement de la page bloqué pendant l'ouverture.
 */
export function Drawer({ open, onClose, title, side = "left", children }: { open: boolean; onClose: () => void; title: string; side?: "left" | "right"; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); document.body.style.overflow = "hidden"; }
    if (!open && d.open) { d.close(); }
    return () => { document.body.style.overflow = ""; };
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cx("m-0 h-full max-h-none w-[min(88vw,22rem)] max-w-none border-0 bg-white p-0 text-ink shadow-pop backdrop:bg-ink/50", side === "left" ? "mr-auto [animation:drawer-in_.2s_ease-out]" : "ml-auto [animation:drawer-in-right_.2s_ease-out]")}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <p className="font-display text-step-1 font-bold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Fermer" className="grid h-10 w-10 place-items-center rounded-ctl hover:bg-mist-deep"><IconClose /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </dialog>
  );
}
