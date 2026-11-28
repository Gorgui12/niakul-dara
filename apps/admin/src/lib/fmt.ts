/** Formats d'affichage (fuseau Africa/Dakar, français). Aucun calcul financier ici : le serveur fait foi. */
export const pct = (r: number | null): string => (r === null ? "—" : `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(r * 100))} %`);

export function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 60_000) return "moins d'1 min";
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.round(h / 24)} j`;
}

export const shortDate = (ms: number): string => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", timeZone: "Africa/Dakar" }).format(new Date(ms));
export const isoDayLabel = (iso: string): string => shortDate(Date.parse(`${iso}T00:00:00Z`));

/** Évolution relative. `null` quand la période précédente est nulle : on n'invente pas un pourcentage. */
export function delta(cur: number, prev: number): { text: string; direction: "up" | "down" | "flat" | "none" } {
  if (prev === 0) return { text: cur === 0 ? "aucune vente sur les deux périodes" : "pas de période comparable", direction: "none" };
  const r = (cur - prev) / prev;
  const abs = Math.abs(Math.round(r * 100));
  if (abs === 0) return { text: "stable vs période précédente", direction: "flat" };
  return { text: `${r > 0 ? "+" : "−"}${abs} % vs période précédente`, direction: r > 0 ? "up" : "down" };
}

export const PERIODS = [{ id: "7", label: "7 jours", days: 7 }, { id: "30", label: "30 jours", days: 30 }, { id: "90", label: "90 jours", days: 90 }] as const;
export function periodRange(days: number, now = Date.now()): { from: number; to: number } {
  const to = now + 1;
  return { from: to - days * 86_400_000, to };
}

export function greeting(now = new Date()): string {
  const h = parseInt(new Intl.DateTimeFormat("fr-FR", { hour: "numeric", hour12: false, timeZone: "Africa/Dakar" }).format(now), 10);
  return h < 5 || h >= 18 ? "Bonsoir" : "Bonjour";
}

export const dateTime = (ms: number): string => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Dakar" }).format(new Date(ms));
export const ago = (ms: number): string => duration(ms);
