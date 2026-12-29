import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, formatMoney, useApi, type Tone } from "@nakul/ui";
import type { AdminReconciliationRun, ReconciliationItem, ReconciliationItemStatus, ReconciliationUploadBody, ReconKind } from "@nakul/api-client";
import { Page, Pager, QueryBoundary, Section, errMsg, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { useCan } from "../lib/perm.js";

const LIMIT = 10;
const STATUS: Record<ReconciliationItemStatus, { label: string; tone: Tone }> = {
  MATCHED: { label: "Concordant", tone: "success" },
  INTERNAL_ONLY: { label: "Absent du relevé", tone: "warning" },
  PROVIDER_ONLY: { label: "Absent du registre", tone: "warning" },
  AMOUNT_MISMATCH: { label: "Montant différent", tone: "danger" },
  CURRENCY_MISMATCH: { label: "Devise différente", tone: "danger" },
  STATUS_MISMATCH: { label: "Statut différent", tone: "danger" },
  DUPLICATE_SUSPECTED: { label: "Doublon suspecté", tone: "danger" },
  RESOLVED: { label: "Résolu", tone: "info" },
};
const KIND: Record<ReconKind, string> = { CAPTURE: "Encaissement", REFUND: "Remboursement", PAYOUT: "Versement vendeur", FEE: "Frais", CHARGEBACK: "Contestation" };
const RESOLUTIONS: Array<{ value: string; label: string }> = [
  { value: "ACCEPT_INTERNAL", label: "Confirmer le registre (écart accepté)" },
  { value: "ACCEPT_PROVIDER", label: "Confirmer le relevé (correction à passer)" },
  { value: "MANUAL_ADJUSTMENT", label: "Ajustement manuel" },
  { value: "ESCALATED", label: "Escalader" },
];

function ItemRow({ runId, item, canResolve }: { runId: string; item: ReconciliationItem; canResolve: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("ACCEPT_INTERNAL");
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => api.admin.reconciliation.resolve(runId, { providerReference: item.providerReference, kind: item.kind, action: action as never, note: note.trim() }),
    onSuccess: () => { setOpen(false); setNote(""); void qc.invalidateQueries({ queryKey: ["admin", "reconciliation"] }); },
  });
  const discrepant = item.status !== "MATCHED" && item.status !== "RESOLVED";
  return (
    <Card className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="font-medium">{KIND[item.kind]} · <span className="font-mono text-xs">{item.providerReference}</span></p>
          <p className="text-xs text-ink-mute">{item.internalAmountMinor !== undefined ? `registre ${formatMoney(item.internalAmountMinor, item.currency)}` : "absent du registre"}{item.providerAmountMinor !== undefined ? ` · relevé ${formatMoney(item.providerAmountMinor, item.currency)}` : ""}{item.differenceMinor ? ` · écart ${formatMoney(item.differenceMinor, item.currency)}` : ""}</p>
        </div>
        <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
      </div>
      {item.notes.length > 0 && <ul className="list-disc pl-5 text-xs text-ink-mute">{item.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {item.resolution && <p className="text-xs text-ink-mute">Résolu ({item.resolution.action}) par {item.resolution.by} le {dateTime(item.resolution.at)} : {item.resolution.note}</p>}
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {discrepant && canResolve && (open ? (
        <div className="space-y-2">
          <label className="block text-xs font-medium">Décision<select className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" value={action} onChange={(e) => setAction(e.target.value)}>{RESOLUTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
          <label className="block text-xs font-medium">Motif (obligatoire)<textarea className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex gap-2"><Button loading={m.isPending} disabled={note.trim().length < 3} onClick={() => m.mutate()}><Deco icon={ICONS.Save} size={16} />Enregistrer la résolution</Button><Button variant="ghost" onClick={() => { setOpen(false); m.reset(); }}><Deco icon={ICONS.X} size={16} />Annuler</Button></div>
        </div>
      ) : <Button variant="secondary" onClick={() => { m.reset(); setOpen(true); }}><Deco icon={ICONS.Scale} size={16} />Résoudre l'écart</Button>)}
    </Card>
  );
}

function RunCard({ run, canResolve }: { run: AdminReconciliationRun; canResolve: boolean }) {
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="font-semibold">{run.provider} <span className="text-xs font-normal text-ink-mute">· {run.id}</span></p><p className="text-xs text-ink-mute">Période {dateTime(run.periodStart)} → {dateTime(run.periodEnd)} · enregistré le {dateTime(run.createdAt)}</p></div>
        <Badge tone={run.summary.intact ? "success" : "danger"}>{run.summary.intact ? "Cohérent" : `${run.summary.discrepancies} écart(s)`}</Badge>
      </div>
      <p className="text-xs text-ink-mute">{run.summary.total} ligne(s) · registre {formatMoney(run.summary.internalTotalMinor)} · relevé {formatMoney(run.summary.providerTotalMinor)} · écart net {formatMoney(run.summary.differenceMinor)}</p>
      {!run.summary.intact && <Alert tone="warning">Des écarts non résolus bloquent le reversement des commandes concernées.</Alert>}
      <ul className="space-y-2">{run.items.map((i) => <li key={`${i.providerReference}:${i.kind}`}><ItemRow runId={run.id} item={i} canResolve={canResolve} /></li>)}</ul>
    </Card>
  );
}

function Upload() {
  const api = useApi();
  const qc = useQueryClient();
  const [provider, setProvider] = useState("fake");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({ mutationFn: (b: ReconciliationUploadBody) => api.admin.reconciliation.upload(b), onSuccess: () => { setText(""); setErr(null); void qc.invalidateQueries({ queryKey: ["admin", "reconciliation"] }); } });
  function parseLines(): { lines: ReconciliationUploadBody["lines"] } | { error: string } {
    let raw: unknown;
    try { raw = JSON.parse(text.trim().startsWith("[") ? text : `[${text.split("\n").filter((l) => l.trim()).join(",")}]`); } catch { return { error: "Le relevé n'est pas un JSON valide (tableau d'objets)." }; }
    if (!Array.isArray(raw)) return { error: "Le relevé doit être un tableau de lignes." };
    const lines = raw.map((r) => {
      const o = r as Record<string, unknown>;
      const occurredAt = typeof o["occurredAt"] === "string" ? Date.parse(o["occurredAt"]) : Number(o["occurredAt"]);
      return { providerReference: String(o["providerReference"] ?? ""), kind: o["kind"] as never, amountMinor: Number(o["amountMinor"]), currency: String(o["currency"] ?? "XOF"), occurredAt, ...(o["feeMinor"] !== undefined ? { feeMinor: Number(o["feeMinor"]) } : {}), ...(o["status"] !== undefined ? { status: o["status"] as never } : {}) };
    });
    return { lines };
  }
  function submit() {
    setErr(null);
    const fromMs = Date.parse(from), toMs = Date.parse(to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return setErr("Période invalide : la fin doit être après le début.");
    const parsed = parseLines();
    if ("error" in parsed) return setErr(parsed.error);
    m.mutate({ provider: provider.trim() || "fake", periodStart: fromMs, periodEnd: toMs, lines: parsed.lines });
  }
  return (
    <Section title="Importer un relevé" hint="Collez le relevé du prestataire (un objet JSON par ligne, ou un tableau). Aucun appel au prestataire n'est effectué : le contrôle est fait contre le registre interne.">
      <Card className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">Prestataire<input className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" value={provider} onChange={(e) => setProvider(e.target.value)} /></label>
          <label className="text-sm font-medium">Début<input type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm font-medium">Fin<input type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="block text-sm font-medium">Lignes du relevé<textarea className="mt-1 w-full rounded-lg border border-slate-300 p-2 font-mono text-xs" rows={6} placeholder='{"providerReference":"PD-1","kind":"CAPTURE","amountMinor":15000,"currency":"XOF","occurredAt":"2026-10-01T10:00:00Z"}' value={text} onChange={(e) => setText(e.target.value)} /></label>
        {err && <Alert tone="danger">{err}</Alert>}
        {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
        <Button loading={m.isPending} disabled={text.trim() === ""} onClick={submit}><Deco icon={ICONS.ScanSearch} size={16} />Analyser le relevé</Button>
      </Card>
    </Section>
  );
}

export function Reconciliation() {
  const api = useApi();
  const can = useCan();
  const u = useUrlState(["offset"] as const);
  const offset = Math.max(0, Number(u.get("offset")) || 0);
  const q = useQuery({ queryKey: ["admin", "reconciliation", offset], queryFn: () => api.admin.reconciliation.list({ limit: LIMIT, offset }), refetchInterval: 30_000 });
  const canResolve = can("finance.manage");
  return (
    <Page title="Rapprochement prestataire" actions={<Link className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline" to="/finances"><Deco icon={ICONS.LayoutDashboard} size={15} />Vue d'ensemble</Link>}>
      <Alert tone="info">Le rapprochement confronte le relevé du prestataire au registre comptable. Un écart <strong>non résolu</strong> gèle le reversement des commandes concernées. {canResolve ? "" : "Votre profil dispose d'un accès en lecture seule."}</Alert>
      {canResolve && <Upload />}
      <Section title="Historique des rapprochements">
        <QueryBoundary q={q} title="Rapprochement prestataire">{(d) => d.items.length === 0 ? <EmptyState title="Aucun rapprochement">Importez un relevé pour lancer le premier contrôle.</EmptyState> : (
          <>
            <ul className="space-y-4">{d.items.map((r) => <li key={r.id}><RunCard run={r} canResolve={canResolve} /></li>)}</ul>
            <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
          </>
        )}</QueryBoundary>
      </Section>
    </Page>
  );
}
