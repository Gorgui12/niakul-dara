import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SellerPeriodMetrics } from "@nakul/api-client";
import { Alert, Card, formatMoney, useApi } from "@nakul/ui";
import { BarChart, dayPoints } from "../components/charts.js";
import { Page, QueryBoundary, Section, cx } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PERIODS, delta, duration, pct, periodRange } from "../lib/fmt.js";

export function Analytics() {
  const api = useApi();
  const [days, setDays] = useState<number>(30);
  const q = useQuery({ queryKey: ["seller", "summary", days], queryFn: () => api.seller.summary(periodRange(days)), retry: false });
  const rows = (c: SellerPeriodMetrics, cur = "XOF"): Array<[string, string, number]> => [
    ["Commandes payées", String(c.orders), c.orders], ["Commandes retenues", String(c.retainedOrders), c.retainedOrders], ["Ventes brutes", formatMoney(c.grossMinor, cur), c.grossMinor],
    ["Panier moyen", c.avgBasketMinor === null ? "—" : formatMoney(c.avgBasketMinor, cur), c.avgBasketMinor ?? 0], ["Net réglé", formatMoney(c.settledNetMinor, cur), c.settledNetMinor],
    ["Taux d'acceptation", pct(c.acceptanceRate), 0], ["Taux de refus", pct(c.refusalRate), 0], ["Délai médian de décision", duration(c.medianDecisionMs), 0],
  ];
  return (
    <Page title="Analyses" actions={
      <div role="group" aria-label="Période analysée" className="inline-flex overflow-hidden rounded-lg border border-brand-200 bg-white">
        {PERIODS.map((p) => <button key={p.id} aria-pressed={days === p.days} onClick={() => setDays(p.days)} className={cx("inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium", days === p.days ? "bg-brand-600 text-white" : "text-ink-soft hover:bg-mist")}><Deco icon={ICONS.CalendarDays} size={14} />{p.label}</button>)}
      </div>}>
      <QueryBoundary q={q} title="Analyses">
        {(s) => {
          const prev = rows(s.previous, s.currency), cur = rows(s.current, s.currency);
          const total = s.topProducts.reduce((t, p) => t + p.revenueMinor, 0);
          return (
            <>
              <Section title="Période actuelle et période précédente" hint="Deux périodes de même durée, consécutives. L'évolution n'est calculée que si la période précédente contient des ventes.">
                <div role="region" tabIndex={0} aria-label="Tableau de comparaison (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Comparaison des périodes</caption>
                  <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Indicateur</th><th className="p-3 text-right">Actuelle</th><th className="p-3 text-right">Précédente</th><th className="p-3">Évolution</th></tr></thead>
                  <tbody>{cur.map(([label, v, n], i) => <tr key={label} className="border-t border-slate-100"><td className="p-3">{label}</td><td className="tabular p-3 text-right font-semibold">{v}</td><td className="tabular p-3 text-right">{prev[i]![1]}</td><td className="p-3 text-xs text-ink-mute">{i < 5 ? delta(n, prev[i]![2]).text : "—"}</td></tr>)}</tbody></table></div>
              </Section>
              <Section title="Évolution quotidienne"><div className="grid gap-4 lg:grid-cols-2"><Card><BarChart title="Ventes brutes par jour" points={dayPoints(s.series, "grossMinor")} money currency={s.currency} /></Card><Card><BarChart title="Commandes par jour" points={dayPoints(s.series, "orders")} /></Card></div></Section>
              <Section title="Performance des produits" hint="Sur les commandes retenues de la période. Chiffre d'affaires, pas bénéfice.">
                {s.topProducts.length === 0 ? <Card><p className="text-sm text-ink-mute">Aucune vente retenue sur cette période.</p></Card> : (
                  <div role="region" tabIndex={0} aria-label="Tableau de comparaison (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Meilleurs produits</caption>
                    <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Produit</th><th className="p-3 text-right">Quantité</th><th className="p-3 text-right">Chiffre d'affaires</th><th className="p-3 text-right">Part</th></tr></thead>
                    <tbody>{s.topProducts.map((p) => <tr key={p.productId} className="border-t border-slate-100"><td className="p-3">{p.title}</td><td className="tabular p-3 text-right">{p.quantity}</td><td className="tabular p-3 text-right">{formatMoney(p.revenueMinor, s.currency)}</td><td className="tabular p-3 text-right">{total ? pct(p.revenueMinor / total) : "—"}</td></tr>)}</tbody></table></div>
                )}
              </Section>
              <Alert tone="info"><strong>Ce que nous ne pouvons pas encore mesurer :</strong> taux de conversion et visites (pas de suivi par vendeur), marge (prix d'achat inconnu), retours par motif, performance par variante (pas de variantes). Ces indicateurs apparaîtront quand les données existeront ; nous n'affichons aucune valeur estimée à leur place.</Alert>
            </>
          );
        }}
      </QueryBoundary>
    </Page>
  );
}
