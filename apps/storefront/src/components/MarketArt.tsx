import { cx } from "@/ui";
import { paletteFor } from "@/lib/market-palette";

/**
 * Illustrations géométriques originales « marché de Dakar / wax ».
 * Purement décoratives (aria-hidden) : elles illustrent une famille ou l'ambiance du marché et ne prétendent jamais
 * représenter une photo d'un produit précis. Aucune ressource réseau, aucun id de SVG (aucune collision multi-instances).
 */

export function WaxStrip({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 16" className={cx("block w-full", className)} preserveAspectRatio="none" aria-hidden focusable="false">
      <rect width="240" height="16" fill="#0d1b3e" />
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i} transform={`translate(${i * 20} 0)`}>
          <polygon points="2,8 10,1 18,8 10,15" fill={i % 3 === 0 ? "#f2b01e" : i % 3 === 1 ? "#be185d" : "#16a34a"} />
          <polygon points="10,4 14,8 10,12 6,8" fill="#fffbeb" />
        </g>
      ))}
    </svg>
  );
}

function Diamond({ x, y, s, fill }: { x: number; y: number; s: number; fill: string }) {
  return <polygon points={`${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`} fill={fill} />;
}

export function CategoryArt({ icon, seed = "", className }: { icon?: string | undefined; seed?: string; className?: string }) {
  const pal = paletteFor(icon, seed);
  return (
    <svg viewBox="0 0 320 220" className={cx("block h-auto w-full", className)} aria-hidden focusable="false">
      {/* Fond pastel de la famille + soleil + trames géométriques wax */}
      <rect width="320" height="220" fill={pal.softHex} />
      <circle cx="268" cy="44" r="58" fill={pal.accentHex} opacity="0.22" />
      <circle cx="44" cy="182" r="46" fill={pal.hex} opacity="0.14" />
      {[24, 56, 88, 264, 296].map((x, i) => <Diamond key={`t${i}`} x={x} y={24} s={7} fill={i % 2 ? pal.hex : pal.accentHex} />)}
      {[20, 52, 84, 236, 268, 300].map((x, i) => (
        <polygon key={`b${i}`} points={`${x},212 ${x + 16},194 ${x + 32},212`} fill={i % 3 === 0 ? "#0d1b3e" : i % 3 === 1 ? pal.hex : pal.accentHex} opacity="0.85" />
      ))}
      <rect y="214" width="320" height="6" fill={pal.deepHex} />

      {icon === "device" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <g transform="rotate(-12 112 118)">
            <rect x="66" y="50" width="88" height="146" rx="16" fill={pal.accentHex} />
            <rect x="74" y="64" width="72" height="112" rx="8" fill="#fffbeb" />
          </g>
          <rect x="110" y="28" width="108" height="168" rx="20" fill="#0d1b3e" />
          <rect x="120" y="42" width="88" height="140" rx="12" fill="#ffffff" stroke="none" />
          <polygon points="120,42 208,42 208,106 120,76" fill={pal.hex} stroke="none" />
          <polygon points="164,84 190,110 164,136 138,110" fill={pal.accentHex} stroke="none" />
          <circle cx="164" cy="110" r="12" fill="#f2b01e" stroke="none" />
          <rect x="120" y="148" width="88" height="34" fill="#166534" stroke="none" />
          <rect x="148" y="32" width="32" height="5" rx="2.5" fill="#ffffff" stroke="none" />
          <path d="M236 64c14 10 14 36 0 46M248 50c24 18 24 58 0 76" fill="none" stroke={pal.deepHex} strokeWidth="5" strokeLinecap="round" />
        </g>
      )}

      {icon === "laptop" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <rect x="66" y="46" width="188" height="122" rx="14" fill="#0d1b3e" />
          <rect x="78" y="58" width="164" height="98" rx="6" fill="#ecfeff" stroke="none" />
          <rect x="78" y="58" width="164" height="22" fill={pal.hex} stroke="none" />
          <rect x="90" y="90" width="46" height="52" rx="5" fill="#f2b01e" stroke="none" />
          <rect x="144" y="90" width="86" height="10" rx="5" fill={pal.deepHex} stroke="none" />
          <rect x="144" y="108" width="66" height="8" rx="4" fill="#0891b2" stroke="none" />
          <rect x="144" y="124" width="76" height="18" rx="6" fill="#be185d" stroke="none" />
          <path d="M44 168h232l18 20H26z" fill="#cbd5e1" />
          <rect x="136" y="170" width="48" height="8" rx="3" fill="#64748b" stroke="none" />
          <circle cx="160" cy="68" r="4" fill="#ffffff" stroke="none" />
        </g>
      )}

      {icon === "shirt" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <path d="M44 28h232" stroke={pal.deepHex} strokeWidth="6" strokeLinecap="round" />
          <path d="M160 44c0-10 12-10 12-2" fill="none" stroke="#0d1b3e" strokeWidth="4" strokeLinecap="round" />
          <path d="M122 50 68 68 50 118l38 14 16-32v96h112V100l16 32 38-14-18-50-54-18c-8 14-20 20-30 20s-22-6-30-20z" fill="#be185d" />
          <polygon points="160,66 176,52 160,46 144,52" fill="#f2b01e" />
          <polygon points="160,52 176,76 160,88 144,76" fill="#f2b01e" />
          <path d="M104 118h112v18H104z" fill="#f2b01e" />
          {[118, 140, 162, 184, 206].map((x) => <Diamond key={x} x={x} y={127} s={7} fill="#0d1b3e" />)}
          {[120, 146, 172, 198].map((x) => <Diamond key={`c${x}`} x={x} y={158} s={9} fill={x % 4 === 0 ? "#f2b01e" : "#ffffff"} />)}
          <path d="M104 184h112" stroke="#f2b01e" strokeWidth="8" />
          <path d="M60 112l36 12M224 124l36-12" stroke="#f2b01e" strokeWidth="7" />
        </g>
      )}

      {icon === "bag" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <g opacity="0.95">
            <path d="M62 96V76a16 16 0 0 1 16-16h38a16 16 0 0 1 16 16v20" fill="none" stroke="#7c2d12" strokeWidth="8" />
            <rect x="48" y="88" width="100" height="82" rx="12" fill="#b45309" />
            <rect x="88" y="112" width="20" height="22" rx="3" fill="#f2b01e" />
          </g>
          <path d="M74 134c26-4 38-28 50-30 16-2 30 22 66 30 28 6 50 12 50 28 0 10-10 12-28 12H84c-14 0-20-6-20-16v-16c0-5 4-7 10-8z" fill="#ffffff" />
          <path d="M98 132c14-8 22-20 28-24 8 6 14 14 22 20l-30 20z" fill={pal.hex} />
          <path d="M172 124c20 6 44 10 56 20h-46l-22-14z" fill="#166534" />
          <path d="M64 160h176v12H84c-12 0-20-4-20-12z" fill="#0d1b3e" />
          <path d="M124 112l14 10M134 104l14 10M144 98l14 10" stroke="#f2b01e" strokeWidth="4" strokeLinecap="round" />
          <circle cx="76" cy="184" r="5" fill={pal.hex} stroke="none" />
        </g>
      )}

      {icon === "sparkle" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <path d="M76 148c-24-18-20-42 4-40 14 2 20 18 12 36z" fill="#166534" />
          <path d="M100 150c-6-24 14-36 28-22 8 10 0 24-28 22z" fill="#16a34a" />
          {[0, 72, 144, 216, 288].map((deg) => (
            <ellipse key={deg} cx="78" cy="66" rx="16" ry="26" fill={deg % 144 === 0 ? "#be185d" : "#f472b6"} transform={`rotate(${deg} 78 92)`} />
          ))}
          <circle cx="78" cy="92" r="11" fill="#f2b01e" />
          <rect x="130" y="100" width="112" height="78" rx="18" fill="#fef3c7" />
          <rect x="122" y="80" width="128" height="26" rx="9" fill="#f2b01e" />
          <rect x="130" y="126" width="112" height="24" fill="#be185d" stroke="none" />
          <circle cx="186" cy="138" r="8" fill="#f2b01e" stroke="none" />
          <path d="M256 62l5 12 12 5-12 5-5 12-5-12-12-5 12-5z" fill="#f2b01e" />
        </g>
      )}

      {icon === "home" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <path d="M52 28v36" stroke="#0d1b3e" />
          <path d="M28 78l24-30 24 30z" fill="#f2b01e" />
          <path d="M268 128c-8-28 12-44 18-58 8 22 6 44-18 58z" fill="#166534" />
          <path d="M268 128c-22-12-24-32-22-48 16 10 24 26 22 48z" fill="#16a34a" />
          <path d="M252 126h32l-6 32h-20z" fill="#ea580c" />
          <rect x="76" y="92" width="168" height="58" rx="16" fill="#ea580c" />
          <rect x="62" y="120" width="196" height="48" rx="14" fill="#c2410c" />
          <rect x="92" y="100" width="48" height="44" rx="8" fill="#be185d" />
          <Diamond x={116} y={122} s={12} fill="#f2b01e" />
          <rect x="178" y="100" width="48" height="44" rx="8" fill="#0891b2" />
          <circle cx="202" cy="122" r="10" fill="#f2b01e" />
          <path d="M82 168v14M238 168v14" strokeWidth="7" strokeLinecap="round" />
          <path d="M56 186h208" stroke={pal.deepHex} strokeWidth="4" strokeLinecap="round" />
        </g>
      )}

      {icon === "plug" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <rect x="104" y="24" width="112" height="170" rx="14" fill="#f0fdfa" />
          <path d="M104 86h112" />
          <rect x="196" y="46" width="8" height="28" rx="4" fill="#0d1b3e" />
          <rect x="196" y="98" width="8" height="44" rx="4" fill="#0d1b3e" />
          <rect x="118" y="38" width="28" height="20" rx="4" fill="#166534" stroke="none" />
          <circle cx="66" cy="64" r="18" fill="#f2b01e" />
          <path d="M66 54v20M56 64h20" stroke="#0d1b3e" strokeWidth="4" strokeLinecap="round" />
          <path d="M64 120c14-10 14 10 28 0M242 132c12-8 12 10 26 0" fill="none" stroke={pal.hex} strokeWidth="5" strokeLinecap="round" />
          <rect x="220" y="148" width="56" height="40" rx="8" fill={pal.hex} />
          <path d="M236 148v-10h24v10" fill="none" />
        </g>
      )}

      {icon === "ball" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
          <path d="M44 64c48-36 150-40 232-4" fill="none" stroke={pal.accentHex} strokeWidth="10" />
          <path d="M40 174c62 30 164 28 240-8" fill="none" stroke={pal.secondHex} strokeWidth="10" />
          <circle cx="160" cy="114" r="62" fill="#ffffff" />
          <polygon points="160,88 184,106 175,132 145,132 136,106" fill="#0d1b3e" />
          <path d="M160 88V54M184 106l34-14M175 132l22 30M145 132l-22 30M136 106l-34-14" fill="none" strokeWidth="3" />
          <path d="M136 62l24-8 26 12M208 78l14 14 0 26M198 166l-26 10-28-4M112 162l-18-20-8-18" fill="none" strokeWidth="3" />
        </g>
      )}

      {icon === "gamepad" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
          <path d="M100 74h120c28 0 46 28 52 58 4 20-18 28-30 12l-20-24H98l-20 24c-12 16-34 8-30-12 6-30 24-58 52-58z" fill="#16419f" />
          <rect x="94" y="100" width="12" height="34" rx="3" fill="#f2b01e" />
          <rect x="83" y="111" width="34" height="12" rx="3" fill="#f2b01e" />
          <circle cx="212" cy="106" r="7" fill="#be185d" stroke="none" />
          <circle cx="228" cy="120" r="7" fill="#16a34a" stroke="none" />
          <circle cx="196" cy="120" r="7" fill="#0891b2" stroke="none" />
          <circle cx="212" cy="134" r="7" fill="#f2b01e" stroke="none" />
          <circle cx="134" cy="136" r="10" fill="#0d1b3e" />
          <circle cx="186" cy="136" r="10" fill="#0d1b3e" />
          <path d="M136 52c14-12 34-12 48 0" fill="none" stroke="#be185d" strokeWidth="6" />
        </g>
      )}

      {icon === "book" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <rect x="36" y="150" width="78" height="16" rx="3" fill="#166534" />
          <rect x="42" y="132" width="72" height="16" rx="3" fill="#be185d" />
          <rect x="38" y="114" width="76" height="16" rx="3" fill="#0891b2" />
          <path d="M104 82c32-14 60-10 56-10 4 0 32-4 56 10v74c-28-12-52-10-56-10-4 0-28-2-56 10z" fill="#ffffff" />
          <path d="M160 76v80" />
          <path d="M118 94h28M118 108h28M118 122h22M174 94h28M174 108h28M174 122h22" stroke="#94a3b8" strokeWidth="3" strokeLinecap="round" />
          <rect x="206" y="128" width="72" height="18" rx="3" fill="#f2b01e" />
          <rect x="210" y="148" width="68" height="18" rx="3" fill="#1d52c9" />
          <polygon points="160,26 166,40 182,42 170,52 174,68 160,59 146,68 150,52 138,42 154,40" fill="#f2b01e" />
        </g>
      )}

      {icon === "baby" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
          <path d="M74 100c0-44 30-66 72-66 36 0 62 24 68 66z" fill="#be185d" />
          <path d="M104 44c-8 16-10 36-10 56M138 36c-2 22-2 42-2 64" stroke="#f2b01e" strokeWidth="7" />
          <path d="M60 102h164l-18 38c-6 12-18 18-32 18h-58c-14 0-26-6-32-18z" fill="#f2b01e" />
          <path d="M218 102l26-30" fill="none" strokeWidth="6" />
          <circle cx="196" cy="164" r="22" fill="#0d1b3e" />
          <circle cx="196" cy="164" r="9" fill="#f2b01e" stroke="none" />
          <circle cx="108" cy="164" r="22" fill="#0d1b3e" />
          <circle cx="108" cy="164" r="9" fill="#f2b01e" stroke="none" />
          <path d="M110 164h86" />
          <circle cx="256" cy="46" r="12" fill="#ffffff" stroke="none" />
        </g>
      )}

      {icon === "basket" && (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <path d="M112 110 142 52M208 110 178 52" fill="none" stroke="#78350f" strokeWidth="8" strokeLinecap="round" />
          <path d="M126 112V74h14v38" fill="#15803d" />
          <circle cx="146" cy="92" r="20" fill="#ea580c" />
          <circle cx="192" cy="88" r="22" fill="#16a34a" />
          <circle cx="192" cy="88" r="16" fill="#be185d" stroke="none" />
          <circle cx="188" cy="86" r="2" fill="#0d1b3e" stroke="none" /><circle cx="198" cy="92" r="2" fill="#0d1b3e" stroke="none" />
          <rect x="214" y="64" width="22" height="48" rx="6" fill="#0891b2" />
          <path d="M70 108h180l-20 72H90z" fill="#f2b01e" />
          <path d="M80 130h160M85 152h150" stroke="#78350f" strokeWidth="4" />
          <path d="M110 108l8 72M140 108l4 72M180 108l-4 72M210 108l-8 72" stroke="#78350f" strokeWidth="3" />
        </g>
      )}

      {!icon || (icon !== "device" && icon !== "laptop" && icon !== "shirt" && icon !== "bag" && icon !== "sparkle" && icon !== "home" && icon !== "plug" && icon !== "ball" && icon !== "gamepad" && icon !== "book" && icon !== "baby" && icon !== "basket") ? (
        <g stroke="#0d1b3e" strokeWidth="4" strokeLinejoin="round">
          <path d="M84 84l76-34 76 34v72l-76 34-76-34z" fill="#f2b01e" />
          <path d="M84 84l76 34 76-34M160 118v72" fill="none" />
          <path d="M122 68l76 34" stroke="#be185d" strokeWidth="12" />
          <rect x="174" y="126" width="34" height="24" rx="3" fill="#ffffff" />
        </g>
      ) : null}
    </svg>
  );
}

/** Silhouette décorative de Dakar : soleil de millet, baobab, collines des Mamelles et son phare, vagues de la Corniche. */
export function DakarScene({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 640 340" className={cx("block w-full", className)} aria-hidden focusable="false">
      <circle cx="440" cy="124" r="86" fill="#f2b01e" />
      <circle cx="440" cy="124" r="104" fill="none" stroke="#f2b01e" strokeWidth="3" strokeDasharray="6 10" opacity="0.7" />
      {/* Baobab */}
      <g fill="#0d1b3e">
        <path d="M118 286c6-46 12-86 10-126h30c-2 40 4 80 10 126z" />
        <path d="M128 176 96 132M150 176l32-44M138 170v-54" stroke="#0d1b3e" strokeWidth="12" strokeLinecap="round" />
        <ellipse cx="92" cy="118" rx="40" ry="24" />
        <ellipse cx="138" cy="98" rx="52" ry="28" />
        <ellipse cx="186" cy="118" rx="42" ry="24" />
        <ellipse cx="118" cy="134" rx="46" ry="20" />
        <ellipse cx="166" cy="134" rx="44" ry="20" />
      </g>
      {/* Deux mamelles et Phare des Mamelles */}
      <path d="M226 288c34-78 92-96 132-26 22-56 72-70 104 26z" fill="#133577" />
      <path d="M344 168h18l5 62h-28z" fill="#fffbeb" />
      <rect x="342" y="156" width="22" height="12" rx="2" fill="#be185d" />
      <polygon points="338,156 353,142 368,156" fill="#f2b01e" />
      <path d="M364 162h70M326 162h-34" stroke="#f2b01e" strokeWidth="4" strokeLinecap="round" opacity="0.85" />
      {/* Corniche / Atlantique */}
      <path d="M0 268c70-20 120 20 190 0s120-18 190 0 160 16 260-6v78H0z" fill="#0891b2" opacity="0.85" />
      <path d="M0 292c80-18 140 18 220 0s140-16 220 0 130 12 200-4v52H0z" fill="#1d52c9" />
      <path d="M24 284c30-8 58-8 88 0M274 286c30-8 58-8 88 0M504 282c30-8 58-8 88 0" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" fill="none" opacity="0.85" />
      <path d="M40 58q10-10 20 0M66 48q8-8 16 0M214 64q10-10 20 0" fill="none" stroke="#dbe7ff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
