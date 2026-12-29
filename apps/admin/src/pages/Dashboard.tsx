import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, formatMoney, useApi } from "@nakul/ui";
import { BarChart, ShareBars } from "../components/charts.js";
import { Kpi, Page, QueryBoundary, Section } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PERIODS, dateTime, isoDayLabel, periodRange } from "../lib/fmt.js";
import { paymentInfo, STATE_LABEL } from "@nakul/ui";
import type { ParcelState } from "@nakul/api-client";

const PRIO = { 1: { label: "Urgent", tone: "danger" as const }, 2: { label: "À traiter", tone: "warning" as const }, 3: { label: "À surveiller", tone: "info" as const } };

export function Dashboard() {
  const api = useApi();
  const [days, setDays] = useState<number>(30);
  const q = useQuery({ queryKey: ["admin", "summary", days], queryFn: () => api.admin.summary(periodRange(days)), refetchInterval: 60_000 });
  return (
    <Page title="Tableau de bord" actions={
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Période">
        {PERIODS.map((p) => <Button key={p.id} variant={days === p.days ? "primary" : "secondary"} aria-pressed={days === p.days} onClick={() => setDays(p.days)}><Deco icon={ICONS.CalendarDays} size={15} />{p.label}</Button>)}
      </div>
    }>
      <QueryBoundary q={q} title="Tableau de bord">{(s) => {
        const prios = [...s.priorities];
        if (s.cases && s.cases.open > 0) prios.unshift({ id: "cases", priority: s.cases.overdue > 0 ? 1 : 2, count: s.cases.open, title: "Cas opérationnels ouverts", explanation: s.cases.overdue > 0 ? `${s.cases.overdue} cas dépassent leur échéance.` : "Anomalies de paiement, de livraison ou réclamations en cours de traitement.", action: "Prendre un cas et le résoudre avec un motif.", href: "/cas" });
        const money = (n: number) => formatMoney(n, s.currency);
        return (
          <>
            <p className="text-xs text-ink-mute" aria-live="polite">Données du {dateTime(s.generatedAt)} (fuseau Africa/Dakar), actualisées chaque minute. Période : {isoDayLabel(new Date(s.period.from).toISOString().slice(0, 10))} → {isoDayLabel(new Date(s.period.to - 1).toISOString().slice(0, 10))}.</p>
            <Section title="Actions prioritaires" hint="Uniquement des situations réellement constatées, avec l'écran de résolution.">
              {prios.length === 0 ? <Card><p className="text-sm text-ink-soft">Rien à traiter pour le moment.</p></Card> : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {prios.map((p) => (
                    <li key={p.id}><Card className="h-full space-y-1 p-4">
                      <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold"><Deco icon={p.priority === 1 ? ICONS.AlertTriangle : p.priority === 2 ? ICONS.Clock : ICONS.Eye} size={17} className={p.priority === 1 ? "text-red-600" : "text-amber-700"} />{p.title}</h3><div className="flex items-center gap-2"><Badge tone={PRIO[p.priority].tone}>{PRIO[p.priority].label}</Badge><span className="tabular text-lg font-bold" aria-label={`${p.count} éléments`}>{p.count}</span></div></div>
                      <p className="text-sm text-ink-soft">{p.explanation}</p>
                      <p className="text-xs text-ink-mute">Action : {p.action}</p>
                      <Link to={p.href} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 underline">Ouvrir<Deco icon={ICONS.ArrowRight} size={14} /></Link>
                    </Card></li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Commandes" hint="Commande reçue = commande créée sur la période, payée ou non. Paiement confirmé = succès enregistré par le prestataire (jamais déduit du navigateur).">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Commandes reçues" value={s.orders.received} />
                <Kpi label="Paiements confirmés" value={s.orders.confirmed} />
                <Kpi label="Paiements en attente" value={s.orders.pendingPayment} />
                <Kpi label="Paiements échoués ou expirés" value={s.orders.failedPayments} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card className="p-4"><BarChart title="Commandes reçues par jour" points={s.series.map((d) => ({ label: isoDayLabel(d.day), value: d.orders }))} unit="commandes" /></Card>
                <Card className="p-4"><h3 className="mb-2 flex items-center gap-2 font-semibold"><Deco icon={ICONS.Truck} size={17} className="text-brand-600" />Statut des colis</h3><ShareBars title="Colis par statut" rows={Object.entries(s.statusBreakdown).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: STATE_LABEL[k as ParcelState] ?? k, value: v }))} /></Card>
                <Card className="p-4"><h3 className="mb-2 flex items-center gap-2 font-semibold"><Deco icon={ICONS.CreditCard} size={17} className="text-brand-600" />Répartition des paiements</h3><ShareBars title="Paiements par statut" rows={Object.entries(s.paymentBreakdown).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: paymentInfo(k).label, value: v }))} /></Card>
                <Card className="p-4"><h3 className="mb-2 flex items-center gap-2 font-semibold"><Deco icon={ICONS.Flag} size={17} className="text-brand-600" />Réclamations par boutique</h3><ShareBars title="Réclamations par boutique" rows={s.claimsByStore.map((c) => ({ label: c.store, value: c.count }))} /></Card>
              </div>
            </Section>
            {s.finance && (
              <Section title="Finances" hint="Chaque montant a sa définition : ils ne s'additionnent pas entre eux.">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Kpi label="Volume confirmé (période)" value={money(s.finance.confirmedVolumeMinor)} note="Somme des montants encaissés, livraison incluse. Ce n'est ni un chiffre d'affaires ni un revenu de la plateforme." />
                  <Kpi label="Ventes brutes (période)" value={money(s.finance.grossSalesMinor)} note="Produits des colis retenus des commandes confirmées, hors livraison." />
                  <Kpi label="Remboursements (période)" value={money(s.finance.refundedMinor)} note="Montants remboursés sur les paiements de la période." />
                  <Kpi label="Commission de la plateforme (solde)" value={money(s.finance.balances.platformCommissionMinor)} note="Reconnue au registre uniquement après livraison." />
                  <Kpi label="Dû aux vendeurs, en attente (solde)" value={money(s.finance.balances.sellerPendingMinor)} note="Parts des vendeurs en attente de libération." />
                  <Kpi label="Fonds clients détenus (solde)" value={money(s.finance.balances.customerFundsHeldMinor)} note="Argent encaissé non encore attribué : il n'appartient pas à la plateforme." />
                </div>
                <Card className="p-4"><BarChart title="Volume confirmé par jour" points={s.series.map((d) => ({ label: isoDayLabel(d.day), value: d.confirmedVolumeMinor ?? 0 }))} money currency={s.currency} /></Card>
              </Section>
            )}
            <Section title="Vendeurs et catalogue">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Vendeurs actifs (période)" value={s.sellers.active} note="Boutiques avec au moins un colis retenu." />
                <Kpi label="Vendeurs à vérifier" value={s.sellers.byStatus.PENDING} />
                <Kpi label="Vendeurs suspendus" value={s.sellers.byStatus.SUSPENDED} />
                <Kpi label="Produits à modérer" value={s.catalog.pendingModeration} />
              </div>
              <Card className="p-4"><BarChart title="Inscriptions vendeurs par jour" points={s.series.map((d) => ({ label: isoDayLabel(d.day), value: d.newSellers }))} unit="inscriptions" /></Card>
            </Section>
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
