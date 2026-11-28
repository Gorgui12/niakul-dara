import { Glyph } from "@/ui";

const TILES: Array<{ icon: string; bg: string }> = [
  { icon: "device", bg: "bg-ocean-50" }, { icon: "shirt", bg: "bg-white" }, { icon: "home", bg: "bg-ocean-50" },
  { icon: "sparkle", bg: "bg-white" }, { icon: "laptop", bg: "bg-ocean-50" }, { icon: "basket", bg: "bg-white" },
];

/** Composition décorative : un échantillon de familles de produits (glyphes originaux), à l'image d'un catalogue varié. Masquée aux lecteurs d'écran. */
export function HeroArt() {
  return (
    <div aria-hidden className="grid grid-cols-3 gap-3 text-ocean-700">
      {TILES.map((t) => (
        <div key={t.icon} className={`grid aspect-square place-items-center rounded-panel border border-line ${t.bg}`}>
          <Glyph icon={t.icon} className="h-1/2 w-1/2" />
        </div>
      ))}
    </div>
  );
}
