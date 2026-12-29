import type { ReactNode } from "react";
import { paletteFor } from "@/lib/market-palette";
import { cx } from "./kit";
import { ProductPhoto } from "./product-photo";

/** Cote : rep?re de dimension (motif signature). `label` est le texte port? par le trait. */
export function Cote({ label, className }: { label: ReactNode; className?: string }) {
  return <span className={cx("cote", className)}><span className="rule" aria-hidden />{label}<span className="rule" aria-hidden /></span>;
}

/** Glyphes g?n?riques, un par cl? d'ic?ne de la taxonomie (le serveur fournit la cl? ; aucun nom de produit n'est interpr?t?). */
const GLYPHS: Record<string, ReactNode> = {
  device: <g><rect x="20" y="5" width="24" height="46" rx="4" /><path d="M28 45h8" /></g>,
  laptop: <g><rect x="12" y="10" width="40" height="28" rx="2" /><path d="M5 45h54M26 38v7M38 38v7" /></g>,
  headphones: <g><path d="M12 34v-6a20 20 0 0 1 40 0v6" /><rect x="8" y="32" width="10" height="16" rx="3" /><rect x="46" y="32" width="10" height="16" rx="3" /></g>,
  shirt: <g><path d="M22 7 7 15l6 11 7-3v27h24V23l7 3 6-11-15-8c-2 5-6 7-10 7s-8-2-10-7z" /></g>,
  bag: <g><rect x="12" y="20" width="40" height="30" rx="3" /><path d="M22 20v-4a10 10 0 0 1 20 0v4" /></g>,
  sparkle: <g><path d="M32 5l6 16 16 6-16 6-6 16-6-16-16-6 16-6z" /></g>,
  home: <g><path d="M10 38v-9a5 5 0 0 1 5-5h34a5 5 0 0 1 5 5v9" /><rect x="6" y="30" width="52" height="13" rx="4" /><path d="M12 43v5M52 43v5" /></g>,
  plug: <g><rect x="14" y="5" width="36" height="46" rx="3" /><path d="M14 22h36M21 13h5M21 30v8" /></g>,
  ball: <g><circle cx="32" cy="28" r="20" /><path d="M32 8v40M12 28h40M18 14c8 8 8 20 0 28M46 14c-8 8-8 20 0 28" /></g>,
  gamepad: <g><rect x="6" y="16" width="52" height="26" rx="12" /><path d="M20 23v12M14 29h12M42 26h.01M48 32h.01" /></g>,
  book: <g><path d="M8 9h20a4 4 0 0 1 4 4v36a4 4 0 0 0-4-4H8zM56 9H36a4 4 0 0 0-4 4v36a4 4 0 0 1 4-4h20z" /></g>,
  baby: <g><circle cx="32" cy="20" r="11" /><path d="M12 50a20 14 0 0 1 40 0z" /></g>,
  basket: <g><path d="M8 22h48l-5 28H13z" /><path d="M20 22l9-15M44 22l-9-15" /></g>,
  box: <g><path d="M7 17l25-11 25 11v24L32 52 7 41z" /><path d="M7 17l25 11 25-11M32 28v24" /></g>,
};

/** Glyphe seul (d?coration, masqu? aux lecteurs d'?cran par l'appelant). */
export function Glyph({ icon, className }: { icon: string | undefined; className?: string }) {
  return (
    <svg viewBox="0 0 64 56" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {GLYPHS[icon ?? ""] ?? GLYPHS["box"]}
    </svg>
  );
}

/**
 * Visuel produit : photo r?elle (Cloudinary) si disponible, sinon silhouette de remplacement.
 * Le remplacement est annonc? comme tel et ne pr?tend jamais montrer le produit.
 */
export function ProductVisual({ title, icon, imageUrl, alt, className, ratio = "4/3", sizes, priority, width }: { title: string; icon?: string | undefined; imageUrl?: string | null; alt?: string | undefined; className?: string; ratio?: "4/3" | "1/1"; sizes?: string; priority?: boolean; width?: number | undefined }) {
  const pal = paletteFor(icon, title);
  const box = cx("relative flex items-center justify-center overflow-hidden rounded-ctl bg-ocean-50 text-ocean-600", ratio === "1/1" ? "aspect-square" : "aspect-[4/3]", className);
  const fallback = (
    <div role="img" aria-label={`Photo à venir : ${title}`} className={cx(box, "wax-grid-light")} style={{ backgroundColor: pal.softHex }}>
      <svg viewBox="0 0 120 90" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden focusable="false">
        <circle cx="104" cy="14" r="24" fill={pal.accentHex} opacity="0.16" />
        <polygon points="0,78 26,58 52,78" fill={pal.hex} opacity="0.16" />
        <polygon points="68,0 120,0 120,30" fill={pal.hex} opacity="0.12" />
      </svg>
      <span style={{ color: pal.deepHex }} className="relative mb-3 grid h-[46%] w-[46%] place-items-center rounded-full border-2 border-white bg-white/90 shadow-sm">
        <Glyph icon={icon} className="h-3/5 w-3/5" />
      </span>
      <span className="absolute bottom-1.5 left-2 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-ink shadow-sm">Photo à venir</span>
    </div>
  );
  if (imageUrl) {
    return (
      <div className={box}>
        <ProductPhoto src={imageUrl} alt={alt === undefined ? title : alt} sizes={sizes ?? "(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"} priority={priority} width={width} className="object-cover transition-transform duration-base group-hover:scale-[1.02]" fallback={fallback} />
      </div>
    );
  }
  return fallback;
}

/** Prix : montant en police d'affichage, devise en retrait. Aucun faux prix barr? : il n'existe pas de promotion dans les donn?es. */
export function Price({ amount, currency, size = "md", className }: { amount: number; currency: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const n = new Intl.NumberFormat("fr-FR").format(amount).replace(/[  ]/g, " ");
  const cur = currency === "XOF" ? "FCFA" : currency;
  const cls = size === "lg" ? "text-step-2" : size === "sm" ? "text-base" : "text-step-1";
  return <span className={cx("font-display font-bold tabular-nums text-ink", cls, className)}>{n}<span className="ml-1 text-[0.6em] font-semibold text-ink-mute">{cur}</span></span>;
}
