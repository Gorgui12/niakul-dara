import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, formatMoney, useApi, type Tone } from "@nakul/ui";
import type { AdminSettlementBatch, SettlementBatchStatus } from "@nakul/api-client";
import { ConfirmDialog, Page, QueryBoundary, ReasonDialog, Section, errMsg, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { useCan } from "../lib/perm.js";

const STATUS: Record<SettlementBatchStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: "Brouillon", tone: "neutral" },
  PENDING_APPROVAL: { label: "En attente de validation", tone: "warning" },
  APPROVED: { label: "Validé", tone: "info" },
  TRANSMITTED: { label: "Transmis au prestataire", tone: "info" },
  PAID: { label: "Versé", tone: "success" },
  FAILED: { label: "Échec", tone: "danger" },
  CANCELLED: { label: "Annulé", tone: "neutral" },
};
const ACTION_LABEL: Record<string, string> = { approve: "Valider", transmit: "Transmettre", markPaid: "Marquer versé", markFailed: "Marquer en échec", retry: "Réessayer", cancel: "Annuler" };
type Action = AdminSettlementBatch["allowedActions"][number];

function Row({ b }: { b: AdminSettlementBatch }) {
  const api = useApi();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [reference, setReference] = useState(false);
  const [failure, setFailure] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["admin", "settlements"] });
  const m = useMutation({
    mutationFn: (v: { action: Action; body?: { providerReference?: string; reason?: string } }) => api.admin.settlementAction(b.id, v.action, v.body ?? {}),
    onSuccess: () => { setConfirm(null); setReference(false); setFailure(false); refresh(); },
  });
  const start = (a: Action) => { m.reset(); if (a === "markPaid") setReference(true); else if (a === "markFailed") setFailure(true); else setConfirm(a); };
  return (
    <Card className="space-y-2 p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{b.sellerName} <span className="text-xs font-normal text-ink-mute">· lot {b.id}</span></p>
          <p className="text-xs text-ink-mute">{b.itemCount} colis · demandé le {dateTime(b.createdAt)} par {b.createdByName}{b.approvedBy ? ` · validé par ${b.approvedBy}` : ""}{b.attempts > 0 ? ` · ${b.attempts} tentative(s)` : ""}</p>
        </div>
        <div className="text-right"><p className="tabular text-lg font-bold">{formatMoney(b.netMinor, b.currency)}</p><Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge></div>
      </div>
      {b.providerReference && <p className="text-xs text-ink-mute">Référence prestataire : <span className="font-mono">{b.providerReference}</span></p>}
      {b.requiresApproval && b.status === "PENDING_APPROVAL" && <Alert tone="warning">Montant supérieur au seuil : validation par un second regard financier obligatoire.</Alert>}
      {b.failures.length > 0 && <p className="text-xs text-red-700">Dernier échec : {b.failures[b.failures.length - 1]}</p>}
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {b.allowedActions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {b.allowedActions.map((a) => <Button key={a} variant={a === "cancel" || a === "markFailed" ? "danger" : "secondary"} loading={m.isPending && confirm === a} onClick={() => start(a)}><Deco icon={a === "approve" ? ICONS.CheckCircle2 : a === "transmit" ? ICONS.Send : a === "markPaid" ? ICONS.Banknote : a === "markFailed" ? ICONS.XCircle : a === "retry" ? ICONS.RefreshCw : ICONS.X} size={16} />{ACTION_LABEL[a]}</Button>)}
        </div>
      ) : <p className="text-xs text-ink-mute">Aucune action disponible pour votre profil sur ce lot.</p>}
      <ConfirmDialog open={confirm !== null} title={`${ACTION_LABEL[confirm ?? ""] ?? ""} le lot ${b.id} ?`} confirmLabel="Confirmer" danger={confirm === "cancel"} busy={m.isPending} onCancel={() => setConfirm(null)} onConfirm={() => { if (confirm) m.mutate({ action: confirm }); }}>
        <p>Montant : {formatMoney(b.netMinor, b.currency)} · {b.itemCount} colis. L'action est tracée dans le journal d'audit.</p>
      </ConfirmDialog>
      <ReasonDialog open={reference} title={`Confirmer le versement du lot ${b.id}`} intro="Un lot n'est jamais déclaré versé sans référence de paiement : saisissez celle fournie par le prestataire." label="Référence du prestataire" confirmLabel="Confirmer le versement" busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setReference(false); m.reset(); }} onConfirm={(providerReference) => m.mutate({ action: "markPaid", body: { providerReference } })} />
      <ReasonDialog open={failure} title={`Marquer le lot ${b.id} en échec`} intro="Le motif sera conservé et le lot pourra être réessayé." label="Motif de l'échec" confirmLabel="Marquer en échec" danger busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setFailure(false); m.reset(); }} onConfirm={(reason) => m.mutate({ action: "markFailed", body: { reason } })} />
    </Card>
  );
}

export function Settlements() {
  const api = useApi();
  const can = useCan();
  const u = useUrlState(["status"] as const);
  const status = u.get("status");
  const q = useQuery({ queryKey: ["admin", "settlements", status], queryFn: () => api.admin.settlements(status ? { status: status as SettlementBatchStatus } : {}), refetchInterval: 30_000 });
  return (
    <Page title="Versements vendeurs" actions={<Link className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline" to="/finances"><Deco icon={ICONS.LayoutDashboard} size={15} />Vue d'ensemble</Link>}>
      <Alert tone="info">Un lot regroupe des colis livrés d'une même boutique. La validation est assurée par un <strong>second regard</strong> : son auteur ne peut pas l'approuver lui-même, et un lot n'est « versé » qu'avec une référence de paiement du prestataire. {can("finance.manage") ? "" : "Votre profil dispose d'un accès en lecture seule."}</Alert>
      <QueryBoundary q={q} title="Versements vendeurs">{(d) => (
        <>
          <Section title="Situation" actions={
            <label className="text-sm">Statut <select aria-label="Filtrer par statut" className="ml-2 rounded-lg border border-slate-300 px-2 py-1 text-sm" value={status} onChange={(e) => u.set({ status: e.target.value })}><option value="">Tous</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
          }>
            <div className="grid gap-3 sm:grid-cols-3">
              <Card className="p-4"><p className="flex items-center gap-2 text-sm text-ink-mute"><Deco icon={ICONS.Banknote} size={16} className="text-brand-600" />En attente de versement</p><p className="tabular mt-1 text-2xl font-bold">{formatMoney(d.totalPendingMinor, d.currency)}</p><p className="mt-1 text-xs text-ink-mute">Lots non versés et non annulés.</p></Card>
              <Card className="p-4"><p className="flex items-center gap-2 text-sm text-ink-mute"><Deco icon={ICONS.Scale} size={16} className="text-brand-600" />Seuil de double validation</p><p className="tabular mt-1 text-2xl font-bold">{d.approvalThresholdMinor === null ? "—" : formatMoney(d.approvalThresholdMinor, d.currency)}</p><p className="mt-1 text-xs text-ink-mute">Au-delà, l'approbation d'un tiers est requise.</p></Card>
              <Card className="p-4"><p className="flex items-center gap-2 text-sm text-ink-mute"><Deco icon={ICONS.LayoutGrid} size={16} className="text-brand-600" />Répartition</p><p className="mt-1 text-sm">{Object.entries(d.counts).filter(([, n]) => n > 0).map(([k, n]) => <span key={k} className="mr-3 inline-block">{STATUS[k as SettlementBatchStatus].label} : <strong>{n}</strong></span>)}</p></Card>
            </div>
          </Section>
          {d.batches.length === 0 ? <EmptyState title="Aucun lot">Les demandes de versement des vendeurs apparaîtront ici.</EmptyState> : <ul className="space-y-3">{d.batches.map((b) => <li key={b.id}><Row b={b} /></li>)}</ul>}
        </>
      )}</QueryBoundary>
    </Page>
  );
}
