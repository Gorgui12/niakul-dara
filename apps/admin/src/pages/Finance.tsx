import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, formatMoney, useApi } from "@nakul/ui";
import { Kpi, Page, QueryBoundary, Section } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { STORE_STATUS } from "../lib/labels.js";

export function Finance() {
  const api = useApi();
  const q = useQuery({ queryKey: ["admin", "finance"], queryFn: () => api.admin.finance(), refetchInterval: 60_000 });
  return (
    <Page title="Finances" actions={<span className="flex flex-wrap gap-3 text-sm font-semibold"><Link className="inline-flex items-center gap-1.5 text-brand-700 underline" to="/finances/versements"><Deco icon={ICONS.Banknote} size={15} />Versements vendeurs</Link><Link className="inline-flex items-center gap-1.5 text-brand-700 underline" to="/finances/rapprochement"><Deco icon={ICONS.GitCompare} size={15} />Rapprochement</Link><Link className="inline-flex items-center gap-1.5 text-brand-700 underline" to="/finances/paiements"><Deco icon={ICONS.CreditCard} size={15} />Paiements</Link></span>}>
      <QueryBoundary q={q} title="Finances">{(f) => {
        const m = (n: number) => formatMoney(n, f.currency);
        const b = f.balances;
        return (
          <>
            <Alert tone="info">Lecture seule. Chaque ligne est un solde du registre comptable avec sa propre définition : <strong>ils ne s'additionnent pas</strong> et ne sont ni un chiffre d'affaires, ni une trésorerie disponible.</Alert>
            <p className="text-xs text-ink-mute" aria-live="polite">Soldes lus au registre le {dateTime(f.generatedAt)} · {f.invariants.transactions} écriture(s) · équilibre débit/crédit : {f.invariants.balanced ? "vérifié" : "ÉCART DÉTECTÉ"}{f.commissionRule ? ` · commission : règle ${f.commissionRule.id} v${f.commissionRule.version} (${(f.commissionRule.rateBps / 100).toLocaleString("fr-FR")} %)` : ""}.</p>
            {!f.invariants.balanced && <Alert tone="danger">Le registre n'est pas équilibré. Ne prenez aucune décision financière avant analyse.</Alert>}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Kpi label="Fonds clients détenus" value={m(b.customerFundsHeldMinor)} note="Encaissé, pas encore attribué. N'appartient pas à la plateforme." />
              <Kpi label="Dû aux vendeurs, en attente" value={m(b.sellerPendingMinor)} note="Parts des colis livrés, en attente de libération." />
              <Kpi label="Dû aux vendeurs, disponible" value={m(b.sellerAvailableMinor)} note="Libéré (fenêtre de retour écoulée, sans litige). Reversable via les demandes de versement." />
              <Kpi label="Commission de la plateforme" value={m(b.platformCommissionMinor)} note="Revenu comptable reconnu à la livraison." />
              <Kpi label="Revenu de livraison" value={m(b.deliveryRevenueMinor)} note="Frais de livraison reconnus à la livraison." />
              <Kpi label="À recevoir du prestataire" value={m(b.pspClearingMinor)} note="Encaissements enregistrés, à recevoir sur le compte de la plateforme. Aucun règlement bancaire n'est enregistré à ce jour." />
            </div>
            <Section title="Dû par boutique" hint="Montants du registre par vendeur. Ce ne sont pas des versements effectués.">
              {f.sellers.length === 0 ? <p className="text-sm text-ink-mute">Aucun montant dû pour le moment.</p> : (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {f.sellers.map((s) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><span><Link className="underline" to={`/boutiques/${s.id}`}>{s.name}</Link> <Badge tone={STORE_STATUS[s.status].tone}>{STORE_STATUS[s.status].label}</Badge></span><span className="tabular">en attente {m(s.pendingMinor)} · disponible {m(s.availableMinor)}</span></li>)}
                </ul>
              )}
            </Section>
            <Card className="p-4 text-sm text-ink-soft">Les demandes de versement des vendeurs se traitent dans <Link className="font-semibold underline" to="/finances/versements">Versements vendeurs</Link> (double regard, preuve de paiement obligatoire). Les relevés du prestataire se contrôlent dans <Link className="font-semibold underline" to="/finances/rapprochement">Rapprochement</Link>.</Card>
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
