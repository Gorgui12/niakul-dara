import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type SellerPayoutRow, type SellerSettlementBatchRow, type SellerTransaction, type SettlementBatchStatus } from "@nakul/api-client";
import { Alert, Badge, Button, Card, formatDate, formatMoney, useApi } from "@nakul/ui";
import { Page, Pager, QueryBoundary, Section, cx, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, iconForText, ICONS } from "../components/icons.js";
import { download, toCsv } from "../lib/csv.js";

function Tabs() {
  const t = ({ isActive }: { isActive: boolean }) => cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium", isActive ? "bg-brand-600 text-white" : "bg-white text-ink-soft hover:bg-mist");
  return <nav aria-label="Sections financières" className="flex flex-wrap gap-2"><NavLink to="/finances" end className={t}><Deco icon={ICONS.LayoutDashboard} size={16} />Vue d'ensemble</NavLink><NavLink to="/finances/transactions" className={t}><Deco icon={ICONS.Receipt} size={16} />Transactions</NavLink></nav>;
}

function Amount({ label, value, note, tone, provisional }: { label: string; value: string; note: string; tone?: "strong"; provisional?: boolean }) {
  return (
    <Card className={cx("p-4", tone === "strong" && "border-brand-200 bg-brand-50", provisional && "border-dashed border-millet bg-amber-50/40")}>
      <p className="flex items-center gap-2 text-sm text-ink-mute"><Deco icon={iconForText(label)} size={16} className="shrink-0 text-brand-600" />{label}{provisional && <Badge tone="warning">Provisoire</Badge>}</p>
      <p className="tabular mt-1 text-2xl font-bold">{value}</p>
      <p className="mt-1 text-xs text-ink-mute">{note}</p>
    </Card>
  );
}

export function Finance() {
  const api = useApi();
  const q = useQuery({ queryKey: ["seller", "finance"], queryFn: () => api.seller.finance(), retry: false });
  return (
    <Page title="Finances" actions={<Tabs />}>
      <QueryBoundary q={q} title="Finances">
        {(f) => (
          <>
            <Section title="Votre argent, étape par étape" hint="Source : registre comptable de la plateforme (commission déduite). Chaque ligne est un état différent de l'argent : ne les additionnez pas.">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Amount label="En attente" value={formatMoney(f.pendingMinor, f.currency)} note="Colis livrés et réglés, pas encore libérés." tone="strong" />
                <Amount label="Disponible" value={formatMoney(f.availableMinor, f.currency)} note="Libéré par la plateforme et retirable." />
                <Amount label="Estimation en cours" value={formatMoney(f.inProgressEstimateMinor, f.currency)} note="Colis acceptés mais pas livrés, au taux de commission actuel. N'est pas un solde." provisional />
                <Amount label="Fenêtre de retour" value={`${f.returnWindowDays} j`} note="Un colis livré devient reversable après ce délai, sauf réclamation ou litige ouvert." />
              </div>
            </Section>
            <Section title="Ce qui a été réglé">
              <div className="grid gap-3 sm:grid-cols-3">
                <Amount label="Ventes brutes réglées" value={formatMoney(f.grossSettledMinor, f.currency)} note={`${f.settledOrders} colis livré${f.settledOrders > 1 ? "s" : ""} et réglé${f.settledOrders > 1 ? "s" : ""}.`} />
                <Amount label="Commissions prélevées" value={formatMoney(f.commissionSettledMinor, f.currency)} note="Taux enregistré au moment de chaque règlement." />
                <Amount label="Commandes réglées" value={String(f.settledOrders)} note="Une commande est réglée à sa livraison confirmée." />
              </div>
              <p className="text-sm text-ink-soft">Taux de commission actuel : <strong>{(f.commissionBps / 100).toLocaleString("fr-FR")} %</strong>{f.commissionRule ? <> (règle <span className="font-mono text-xs">{f.commissionRule.id} v{f.commissionRule.version}</span>)</> : ""}, appliqué aux nouveaux règlements. Les commandes déjà réglées gardent le taux enregistré à l'époque.</p>
            </Section>
            <Payouts payoutsSupported={f.payoutsSupported} />
          </>
        )}
      </QueryBoundary>
    </Page>
  );
}

const BATCH: Record<SettlementBatchStatus, { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> = {
  DRAFT: { label: "Brouillon", tone: "neutral" },
  PENDING_APPROVAL: { label: "En attente de validation", tone: "warning" },
  APPROVED: { label: "Validé", tone: "info" },
  TRANSMITTED: { label: "Transmis au prestataire", tone: "info" },
  PAID: { label: "Versé", tone: "success" },
  FAILED: { label: "Échec", tone: "danger" },
  CANCELLED: { label: "Annulé", tone: "neutral" },
};

function Payouts({ payoutsSupported }: { payoutsSupported: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["seller", "payouts"], queryFn: () => api.seller.payouts(), retry: false });
  const request = useMutation({
    mutationFn: (ids: string[]) => api.seller.requestPayout(ids),
    onSuccess: () => { setSelected([]); setErr(null); void qc.invalidateQueries({ queryKey: ["seller"] }); },
    onError: (e) => setErr(e instanceof ApiError ? e.message : "Demande impossible"),
  });

  return (
    <Section title="Versements" hint="Un versement regroupe des colis livrés dont les fonds sont devenus disponibles. La plateforme valide la demande (double regard financier) ; aucun virement n'est déclaré sans référence de paiement.">
      {!payoutsSupported && <Alert tone="info">Les demandes de versement ne sont pas encore activées.</Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
      <QueryBoundary q={q} title="Versements">
        {(d) => {
          const paidMinor = d.batches.filter((b) => b.status === "PAID").reduce((t, b) => t + b.netMinor, 0);
          const total = d.eligible.filter((r) => selected.includes(r.sellerOrderId)).reduce((t, r) => t + r.netMinor, 0);
          const belowMin = total > 0 && total < d.minPayoutMinor;
          const canAsk = payoutsSupported && selected.length > 0 && !belowMin;
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Amount label="Reversable maintenant" value={formatMoney(d.eligible.reduce((t, r) => t + r.netMinor, 0), d.currency)} note={`${d.eligible.length} colis prêt${d.eligible.length > 1 ? "s" : ""} à demander en versement.`} tone="strong" />
                <Amount label="Bloqué (fenêtre/litige)" value={formatMoney(d.blocked.reduce((t, r) => t + r.netMinor, 0), d.currency)} note={`${d.blocked.length} colis pas encore reversable.`} />
                <Amount label="Déjà versé" value={formatMoney(paidMinor, d.currency)} note="Total des lots confirmés payés par le prestataire." />
              </div>

              {d.eligible.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-3">
                    <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={selected.length === d.eligible.length} onChange={(e) => setSelected(e.target.checked ? d.eligible.map((r) => r.sellerOrderId) : [])} />Tout sélectionner</label>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-ink-soft">Sélection : <strong className="tabular">{formatMoney(total, d.currency)}</strong></span>
                      <Button loading={request.isPending} disabled={!canAsk} onClick={() => request.mutate(selected)}><Deco icon={ICONS.Banknote} size={16} />Demander un versement</Button>
                    </div>
                  </div>
                  {belowMin && <p className="p-3 text-sm text-amber-700">Le montant minimum d'un versement est {formatMoney(d.minPayoutMinor, d.currency)}.</p>}
                  <div role="region" tabIndex={0} aria-label="Colis reversables (défilable)" className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Colis reversables</caption>
                    <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3" /><th className="p-3">Colis</th><th className="p-3">Livré le</th><th className="p-3 text-right">Net</th></tr></thead>
                    <tbody>{d.eligible.map((r: SellerPayoutRow) => (
                      <tr key={r.sellerOrderId} className="border-t border-slate-100">
                        <td className="p-3"><input type="checkbox" aria-label={`Inclure le colis ${r.sellerOrderId}`} checked={selected.includes(r.sellerOrderId)} onChange={(e) => setSelected((s) => e.target.checked ? [...s, r.sellerOrderId] : s.filter((x) => x !== r.sellerOrderId))} /></td>
                        <td className="p-3">{r.sellerOrderId}</td>
                        <td className="p-3">{r.deliveredAt ? formatDate(r.deliveredAt) : "—"}</td>
                        <td className="tabular p-3 text-right font-semibold">{formatMoney(r.netMinor, r.currency)}</td>
                      </tr>))}</tbody></table></div>
                </div>
              )}

              {d.blocked.length > 0 && (
                <>
                  <h4 className="text-sm font-semibold text-ink-soft">Colis pas encore reversables</h4>
                  <div role="region" tabIndex={0} aria-label="Colis bloqués (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Colis bloqués pour le versement</caption>
                    <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Colis</th><th className="p-3 text-right">Net</th><th className="p-3">Motifs</th></tr></thead>
                    <tbody>{d.blocked.map((r: SellerPayoutRow) => (
                      <tr key={r.sellerOrderId} className="border-t border-slate-100"><td className="p-3">{r.sellerOrderId}</td><td className="tabular p-3 text-right">{formatMoney(r.netMinor, r.currency)}</td><td className="p-3 text-xs text-ink-mute">{r.reasons.join(", ")}</td></tr>))}</tbody></table></div>
                </>
              )}

              <h4 className="text-sm font-semibold text-ink-soft">Historique des demandes</h4>
              {d.batches.length === 0 ? <EmptyState title="Aucune demande de versement">Sélectionnez des colis reversables pour créer votre première demande.</EmptyState> : (
                <div role="region" tabIndex={0} aria-label="Demandes de versement (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Historique des demandes de versement</caption>
                  <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Date</th><th className="p-3">Colis</th><th className="p-3 text-right">Montant</th><th className="p-3">Statut</th><th className="p-3">Référence</th></tr></thead>
                  <tbody>{d.batches.map((b: SellerSettlementBatchRow) => (
                    <tr key={b.id} className="border-t border-slate-100">
                      <td className="whitespace-nowrap p-3">{formatDate(b.createdAt)}</td>
                      <td className="p-3">{b.itemCount}</td>
                      <td className="tabular p-3 text-right font-semibold">{formatMoney(b.netMinor, b.currency)}</td>
                      <td className="p-3"><Badge tone={BATCH[b.status].tone}>{BATCH[b.status].label}</Badge>{b.failures.length > 0 && <p className="mt-1 text-xs text-red-700">{b.failures[b.failures.length - 1]}</p>}</td>
                      <td className="p-3 text-xs text-ink-mute">{b.providerReference ?? "—"}</td>
                    </tr>))}</tbody></table></div>
              )}
              <p className="text-sm"><Link className="inline-flex items-center gap-1.5 font-semibold text-brand-700 underline" to="/finances/transactions"><Deco icon={ICONS.Receipt} size={15} />Voir le détail des transactions</Link></p>
            </>
          );
        }}
      </QueryBoundary>
    </Section>
  );
}

const KIND = { SETTLEMENT: "Règlement de commande", RELEASE: "Libération de fonds", WITHDRAWAL: "Versement" } as const;
const STATUS = { PENDING: { label: "En attente", tone: "warning" as const }, AVAILABLE: { label: "Disponible", tone: "success" as const }, PAID_OUT: { label: "Versé", tone: "info" as const } };
const LIMIT = 25;

export function Transactions() {
  const api = useApi();
  const url = useUrlState(["type", "offset"] as const);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const kind = url.get("type");
  const offset = Math.max(0, Number(url.get("offset")) || 0);
  const q = useQuery({ queryKey: ["seller", "tx", kind, offset], queryFn: () => api.seller.transactions({ kind, limit: LIMIT, offset }), retry: false, placeholderData: (d) => d });
  async function exportAll() {
    setBusy(true); setErr(null);
    try {
      const rows: Array<Array<string | number>> = [["date", "type", "commande", "colis", "brut_fcfa", "commission_fcfa", "montant_fcfa", "statut", "reference_registre"]];
      for (let o = 0; ; o += 200) {
        const p = await api.seller.transactions({ kind, limit: 200, offset: o });
        for (const t of p.items) rows.push([t.at ? new Date(t.at).toISOString() : "", KIND[t.kind], t.orderId ?? "", t.parcelId ?? "", t.grossMinor ?? "", t.commissionMinor ?? "", t.amountMinor, STATUS[t.status].label, t.ledgerTransactionId]);
        if (o + 200 >= p.total) break;
      }
      download(`transactions-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Export impossible"); } finally { setBusy(false); }
  }
  return (
    <Page title="Transactions" actions={<Tabs />}>
      <div className="flex flex-wrap items-end gap-3">
        <div><label htmlFor="type" className="mb-1 block text-sm font-medium">Type</label><select id="type" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={kind} onChange={(e) => url.set({ type: e.target.value })}><option value="">Tous</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <Button variant="secondary" loading={busy} onClick={() => void exportAll()}><Deco icon={ICONS.Download} size={16} />Exporter (CSV)</Button>
      </div>
      {err && <Alert tone="danger">{err}</Alert>}
      <QueryBoundary q={q} title="Transactions">
        {(d) => d.items.length === 0 ? <EmptyState title="Aucune transaction">Un règlement apparaît ici dès qu'un de vos colis est livré.</EmptyState> : (
          <>
            <div role="region" tabIndex={0} aria-label="Journal des transactions (défilable)" className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><caption className="sr-only">Journal des transactions</caption>
              <thead className="bg-mist text-xs uppercase text-ink-mute"><tr><th className="p-3">Date</th><th className="p-3">Type</th><th className="p-3">Commande</th><th className="p-3 text-right">Brut</th><th className="p-3 text-right">Commission</th><th className="p-3 text-right">Montant</th><th className="p-3">Statut</th><th className="p-3">Réf. registre</th></tr></thead>
              <tbody>{d.items.map((t: SellerTransaction) => (
                <tr key={t.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap p-3">{t.at ? formatDate(t.at) : "—"}</td><td className="p-3">{KIND[t.kind]}</td>
                  <td className="p-3">{t.parcelId ? <Link className="text-brand-700 underline" to={`/commandes/${t.parcelId}`}>{t.parcelId}</Link> : "—"}</td>
                  <td className="tabular p-3 text-right">{t.grossMinor === null ? "—" : formatMoney(t.grossMinor, t.currency)}</td>
                  <td className="tabular p-3 text-right">{t.commissionMinor === null ? "—" : `− ${formatMoney(t.commissionMinor, t.currency)}`}</td>
                  <td className="tabular p-3 text-right font-semibold">{formatMoney(t.amountMinor, t.currency)}</td>
                  <td className="p-3"><Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge></td><td className="p-3 text-xs text-ink-mute">{t.ledgerTransactionId}</td>
                </tr>))}</tbody></table></div>
            <Pager total={d.total} limit={LIMIT} offset={offset} onOffset={(n) => url.set({ offset: n ? String(n) : "" } as never)} />
            <p className="text-xs text-ink-mute">Montants lus dans le registre comptable. Certaines écritures n'ont pas de date : le registre ne l'enregistre pas encore.</p>
          </>
        )}
      </QueryBoundary>
    </Page>
  );
}
