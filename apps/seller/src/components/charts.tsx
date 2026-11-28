import { formatMoney } from "@nakul/ui";
import { isoDayLabel } from "../lib/fmt.js";

export interface Point { label: string; value: number }

/**
 * Histogramme SVG léger (aucune bibliothèque). Accessible : résumé textuel (role="img") + tableau de données en repli.
 * Les barres ne sont pas le seul vecteur d'information : chaque valeur figure dans le tableau.
 */
export function BarChart({ title, points, money, currency = "XOF", unit }: { title: string; points: Point[]; money?: boolean; currency?: string; unit?: string }) {
  const fmt = (n: number) => (money ? formatMoney(n, currency) : `${n}${unit ? ` ${unit}` : ""}`);
  const total = points.reduce((t, p) => t + p.value, 0);
  const max = Math.max(...points.map((p) => p.value), 0);
  const best = points.find((p) => p.value === max);
  if (points.length === 0 || total === 0) {
    return <figure><figcaption className="mb-2 text-sm font-medium">{title}</figcaption><p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-ink-mute">Aucune donnée sur cette période.</p></figure>;
  }
  const W = 600, H = 160, PAD = 4, bw = (W - PAD * 2) / points.length;
  const summary = `${title} : total ${fmt(total)}, maximum ${fmt(max)} le ${best ? best.label : ""}, sur ${points.length} jours.`;
  const ticks = [0, 0.5, 1].map((r) => Math.round(max * r));
  return (
    <figure>
      <figcaption className="mb-2 text-sm font-medium">{title}</figcaption>
      <div className="flex gap-2">
        <div className="flex h-40 flex-col justify-between text-right text-[11px] text-ink-mute tabular" aria-hidden>
          {[...ticks].reverse().map((t, i) => <span key={i}>{money ? new Intl.NumberFormat("fr-FR", { notation: "compact" }).format(t) : t}</span>)}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={summary} preserveAspectRatio="none">
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="#bcd2ff" />
          {points.map((p, i) => {
            const h = max === 0 ? 0 : Math.max(p.value > 0 ? 2 : 0, (p.value / max) * (H - 8));
            return <rect key={i} x={PAD + i * bw + 1} y={H - h} width={Math.max(bw - 2, 1)} height={h} rx="1.5" fill="#2f68e6"><title>{`${p.label} : ${fmt(p.value)}`}</title></rect>;
          })}
        </svg>
      </div>
      <div className="ml-8 mt-1 flex justify-between text-[11px] text-ink-mute" aria-hidden><span>{points[0]!.label}</span><span>{points[Math.floor(points.length / 2)]!.label}</span><span>{points[points.length - 1]!.label}</span></div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-brand-700 underline">Voir les valeurs</summary>
        <table className="mt-2 w-full text-left text-xs"><caption className="sr-only">{title}</caption><thead><tr><th className="py-1">Jour</th><th className="py-1 text-right">Valeur</th></tr></thead>
          <tbody>{points.filter((p) => p.value > 0).map((p) => <tr key={p.label} className="border-t border-slate-100"><td className="py-1">{p.label}</td><td className="tabular py-1 text-right">{fmt(p.value)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}

export const dayPoints = (series: Array<{ day: string; orders: number; grossMinor: number }>, key: "orders" | "grossMinor"): Point[] => series.map((d) => ({ label: isoDayLabel(d.day), value: d[key] }));

/** Barres horizontales étiquetées (répartition) : le texte porte l'information, la barre l'illustre. */
export function ShareBars({ title, rows }: { title: string; rows: Array<{ label: string; value: number; display?: string }> }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  if (rows.length === 0) return <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-ink-mute">Aucune donnée sur cette période.</p>;
  return (
    <ul aria-label={title} className="space-y-2">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex justify-between text-sm"><span>{r.label}</span><span className="tabular font-medium">{r.display ?? r.value}</span></div>
          <div className="mt-1 h-2 rounded-full bg-mist-deep" aria-hidden><div className="h-2 rounded-full bg-brand-500" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}
