import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type OpsCase } from "@nakul/api-client";
import { Alert, Badge, Button, Card, Loading, TextField, formatDate, formatMoney, useApi, useMe, type Tone } from "@nakul/ui";
import { EmptyState, ErrorState } from "../components/ui.js";
import { Deco, ICONS, iconForText } from "../components/icons.js";

const SEV: Record<string, Tone> = { P1: "danger", P2: "warning", P3: "info" };

function CaseCard({ c, meId }: { c: OpsCase; meId: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const m = useMutation({
    mutationFn: (v: { a: Parameters<typeof api.admin.caseAction>[1]; body?: Record<string, string> }) => api.admin.caseAction(c.id, v.a, v.body),
    onSuccess: () => { setOpen(false); void qc.invalidateQueries({ queryKey: ["admin", "cases"] }); },
  });
  const mine = c.assignee === meId;
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold"><Deco icon={iconForText(c.kind, ICONS.ListTodo)} size={16} className="text-brand-600" />{c.kind}</p>
        <div className="flex gap-2"><Badge tone={SEV[c.severity] ?? "neutral"}>{c.severity}</Badge><Badge>{c.status}</Badge></div>
      </div>
      <p className="text-sm">{c.detail}</p>
      <p className="text-xs text-slate-600">{c.id} · échéance {formatDate(c.dueAt)}{c.amountAtStakeMinor > 0 ? ` · enjeu ${formatMoney(c.amountAtStakeMinor)}` : ""}{c.assignee ? ` · assigné à ${c.assignee}` : ""}</p>
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Action impossible"}</Alert>}
      <div className="flex flex-wrap gap-2">
        {c.status === "OPEN" && <Button loading={m.isPending} onClick={() => m.mutate({ a: "claim" })}><Deco icon={ICONS.Hand} size={16} />Prendre</Button>}
        {mine && ["IN_PROGRESS", "WAITING"].includes(c.status) && <><Button onClick={() => setOpen(true)}><Deco icon={ICONS.CheckCircle2} size={16} />Résoudre</Button><Button variant="ghost" onClick={() => m.mutate({ a: "release" })}><Deco icon={ICONS.Undo2} size={16} />Relâcher</Button></>}
        {c.status === "PENDING_APPROVAL" && c.resolution?.by !== meId && <Button loading={m.isPending} onClick={() => m.mutate({ a: "approve" })}><Deco icon={ICONS.Check} size={16} />Approuver la résolution</Button>}
        {c.status === "PENDING_APPROVAL" && c.resolution?.by === meId && <span className="text-sm text-slate-600">En attente d'un second administrateur (quatre yeux).</span>}
      </div>
      {open && (
        <form className="max-w-md space-y-2" onSubmit={(e) => { e.preventDefault(); m.mutate({ a: "resolve", body: { code, note } }); }}>
          <TextField label="Code de résolution" placeholder="ex. REFUNDED_MANUALLY" value={code} onChange={(e) => setCode(e.target.value)} required />
          <TextField label="Note (journalisée)" value={note} onChange={(e) => setNote(e.target.value)} required />
          <Button type="submit" loading={m.isPending} disabled={!code.trim() || !note.trim()}><Deco icon={ICONS.Check} size={16} />Valider la résolution</Button>
        </form>
      )}
    </Card>
  );
}

export function Cases() {
  const api = useApi();
  const me = useMe();
  const q = useQuery({ queryKey: ["admin", "cases"], queryFn: () => api.admin.cases(), refetchInterval: 15_000 });
  return (
    <div className="space-y-4">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight"><Deco icon={ICONS.ListTodo} size={24} className="shrink-0 text-brand-600" />Cas à traiter</h1></div>
      <p className="text-sm text-slate-600">Anomalies de paiement et de livraison, remboursements dus (refus vendeur) et réclamations. Chaque action est journalisée.</p>
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> :
        q.data!.length === 0 ? <EmptyState title="Aucun cas ouvert" /> : <ul className="space-y-3">{q.data!.map((c) => <li key={c.id}><CaseCard c={c} meId={me.data?.id ?? ""} /></li>)}</ul>}
    </div>
  );
}
