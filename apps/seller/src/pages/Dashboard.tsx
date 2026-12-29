import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { SellerSummary, TodoItem } from "@nakul/api-client";
import { Alert, Badge, Card, STATE_LABEL, formatMoney, useApi, useMe } from "@nakul/ui";
import { BarChart, ShareBars, dayPoints } from "../components/charts.js";
import { Kpi, Page, QueryBoundary, Section, cx, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PERIODS, delta, duration, greeting, pct, periodRange } from "../lib/fmt.js";
import type { ParcelState } from "@nakul/api-client";

const PRIORITY = { 1: { label: "Urgent", tone: "danger" as const, icon: "!" }, 2: { label: "Important", tone: "warning" as const, icon: "•" }, 3: { label: "À améliorer", tone: "info" as const, icon: "○" } };

function Todo({ items }: { items: TodoItem[] }) {
  if (items.length === 0) return <Card><div className="flex items-center gap-2.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700"><Deco icon={ICONS.CheckCircle2} size={20} /></span><p className="font-medium">Rien à traiter pour le moment.</p></div><p className="mt-1 text-sm text-ink-mute">Les nouvelles commandes, ruptures de stock et réclamations apparaîtront ici dès qu'elles existent.</p></Card>;
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {items.map((t) => (
        <li key={t.id}>
          <Link to={t.href} className="flex items-center gap-3 p-4 hover:bg-mist">
            <span aria-hidden className="tabular grid h-9 min-w-9 place-items-center rounded-full bg-brand-50 px-2 font-bold text-brand-700">{t.count}</span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{t.title}</span><span className="block text-sm text-ink-mute">{t.detail}</span></span>
            <Deco icon={t.priority === 1 ? ICONS.AlertTriangle : t.priority === 2 ? ICONS.Clock : ICONS.Sparkles} size={18} className={t.priority === 1 ? "shrink-0 text-red-600" : t.priority === 2 ? "shrink-0 text-amber-600" : "shrink-0 text-brand-600"} />
            <Badge tone={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Badge>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  const d = delta(cur, prev);
  const mark = d.direction === "up" ? "▲ " : d.direction === "down" ? "▼ " : "";
  return <>{mark}{d.text}</>;
}

function Content({ s, days }: { s: SellerSummary; days: number }) {
  const c = s.current, p = s.previous;
  const statusRows = Object.entries(s.statusBreakdown).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: STATE_LABEL[k as ParcelState] ?? k, value: v }));
  const top = s.topProducts.map((t) => ({ label: t.title, value: t.revenueMinor, display: `${formatMoney(t.revenueMinor, s.currency)} · ${t.quantity} vendu${t.quantity > 1 ? "s" : ""}` }));
  return (
    <>
      <Section title="À traiter maintenant" hint="Classé par règles fixes : un client ou de l'argent attend (urgent), des ventes sont bloquées (important), amélioration (à améliorer).">
        <Todo items={s.todo} />
      </Section>

      <Section title={`Résultats sur ${days} jours`} hint="Comparés à la période précédente de même durée.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi strong label="Ventes brutes" value={formatMoney(c.grossMinor, s.currency)} note={<><Delta cur={c.grossMinor} prev={p.grossMinor} /><br />Produits des commandes retenues, hors livraison.</>} />
          <Kpi label="Commandes payées" value={c.orders} note={<><Delta cur={c.orders} prev={p.orders} /><br />{c.retainedOrders} retenue{c.retainedOrders > 1 ? "s" : ""} (hors refus/remboursements).</>} />
          <Kpi label="Panier moyen" value={c.avgBasketMinor === null ? "—" : formatMoney(c.avgBasketMinor, s.currency)} note={c.avgBasketMinor === null ? "Aucune commande retenue." : "Ventes brutes ÷ commandes retenues."} />
          <Kpi label="Net réglé" value={formatMoney(c.settledNetMinor, s.currency)} note="Votre part (commission déduite) des colis livrés et réglés. Ce n'est pas de l'argent disponible." />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Taux d'acceptation" value={pct(c.acceptanceRate)} note="Acceptées ÷ (acceptées + refusées)." />
          <Kpi label="Taux de refus" value={pct(c.refusalRate)} note="Refusées ÷ commandes payées." />
          <Kpi label="Délai médian de décision" value={duration(c.medianDecisionMs)} note="Paiement → acceptation ou refus." />
          <Kpi label="Taux de retour" value={pct(c.returnRate)} note="Retours ÷ colis livrés." />
        </div>
        <details className="rounded-lg bg-white p-3 text-sm"><summary className="cursor-pointer font-medium text-brand-700">Définitions et limites</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
            <li>Une commande est un colis <strong>payé</strong> de votre boutique, daté par la création de la commande (fuseau {s.period.timezone}).</li>
            <li>« Retenue » : ni refusée, ni remboursée, ni annulée.</li>
            <li>Ventes brutes ≠ argent reçu : un colis non livré n'est pas encore réglé.</li>
            <li>Le taux de conversion n'est pas affiché : la boutique ne mesure pas encore les visites par vendeur. Aucune marge n'est calculée : le prix d'achat n'est pas connu.</li>
            <li>Un taux affiche « — » quand il n'y a rien à diviser, jamais 0 % par défaut.</li>
          </ul></details>
      </Section>

      <Section title="Évolution">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card><BarChart title="Ventes brutes par jour" points={dayPoints(s.series, "grossMinor")} money currency={s.currency} /></Card>
          <Card><BarChart title="Commandes payées par jour" points={dayPoints(s.series, "orders")} /></Card>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Statuts des commandes"><Card><ShareBars title="Répartition des statuts" rows={statusRows} /></Card></Section>
        <Section title="Produits qui rapportent le plus" hint="Chiffre d'affaires (pas bénéfice)."><Card><ShareBars title="Meilleurs produits" rows={top} /></Card></Section>
      </div>

      <Section title="Catalogue en un coup d'œil">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Produits en vente" value={s.catalog.active} note={`${s.catalog.total} au total`} />
          <Kpi label="En modération" value={s.catalog.pendingModeration} note={`${s.catalog.rejected} rejeté${s.catalog.rejected > 1 ? "s" : ""}`} />
          <Kpi label="Ruptures" value={s.catalog.outOfStock} note="Publiés mais indisponibles." />
          <Kpi label="Stocks faibles" value={s.catalog.lowStock} note="Sous le seuil d'alerte." />
        </div>
      </Section>
    </>
  );
}

export function Dashboard() {
  const api = useApi();
  const me = useMe();
  const [days, setDays] = useState<number>(30);
  const profile = useQuery({ queryKey: ["seller", "me"], queryFn: () => api.seller.me(), retry: false });
  const summary = useQuery({ queryKey: ["seller", "summary", days], queryFn: () => api.seller.summary(periodRange(days)), retry: false });
  const store = profile.data?.store;
  const steps = profile.data?.onboarding;
  return (
    <Page
      title={`${greeting()}${me.data ? `, ${me.data.name.split(" ")[0]}` : ""}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Période analysée" className="inline-flex overflow-hidden rounded-lg border border-brand-200 bg-white">
            {PERIODS.map((p) => <button key={p.id} aria-pressed={days === p.days} onClick={() => setDays(p.days)} className={cx("inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium", days === p.days ? "bg-brand-600 text-white" : "text-ink-soft hover:bg-mist")}><Deco icon={ICONS.CalendarDays} size={14} />{p.label}</button>)}
          </div>
        </div>
      }
    >
      {store && <p className="-mt-4 text-sm text-ink-mute">{store.name} · {store.city}</p>}
      {steps && steps.done < steps.total && (
        <Card className="border-millet bg-amber-50/50">
          <p className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.ListChecks} size={18} className="shrink-0 text-brand-700" />{`Profil boutique : ${steps.done} étape${steps.done > 1 ? "s" : ""} sur ${steps.total}`}</p>
          <div className="mt-2 h-2 rounded-full bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={steps.total} aria-valuenow={steps.done} aria-label="Progression du profil"><div className="h-2 rounded-full bg-millet" style={{ width: `${(steps.done / steps.total) * 100}%` }} /></div>
          <p className="mt-2 text-sm text-ink-soft">Prochaine étape : {steps.steps.find((x) => !x.done)?.label}. <Link to="/profil" className="inline-flex items-center gap-1 font-semibold text-brand-700 underline">Voir la checklist<Deco icon={ICONS.ArrowRight} size={14} /></Link></p>
        </Card>
      )}
      <div className="flex flex-wrap gap-2" aria-label="Raccourcis">
        <Link to="/produits/nouveau" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"><Deco icon={ICONS.Plus} size={16} />Ajouter un produit</Link>
        <Link to="/produits/import" className="inline-flex items-center gap-2 rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"><Deco icon={ICONS.Upload} size={16} />Importer des produits</Link>
        <Link to="/finances" className="inline-flex items-center gap-2 rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"><Deco icon={ICONS.Wallet} size={16} />Voir les finances</Link>
      </div>
      <QueryBoundary q={summary} title="Tableau de bord">{(s) => <Content s={s} days={days} />}</QueryBoundary>
      {summary.isFetching && !summary.isLoading && <Alert tone="info">Actualisation…</Alert>}
      {summary.data && summary.data.current.orders === 0 && summary.data.catalog.total === 0 && <EmptyState title="Bienvenue !">Ajoutez votre premier produit pour commencer à vendre.</EmptyState>}
    </Page>
  );
}
