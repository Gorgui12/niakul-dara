import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type OpsCase } from "@nakul/api-client";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Loading, PageTitle, TextField, formatDate, formatMoney, useApi, useMe, type Tone } from "@nakul/ui";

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
        <p className="font-semibold">{c.kind}</p>
        <div className="flex gap-2"><Badge tone={SEV[c.severity] ?? "neutral"}>{c.severity}</Badge><Badge>{c.status}</Badge></div>
      </div>
      <p className="text-sm">{c.detail}</p>
      <p className="text-xs text-slate-600">{c.id} · échéance {formatDate(c.dueAt)}{c.amountAtStakeMinor > 0 ? ` · enjeu ${formatMoney(c.amountAtStakeMinor)}` : ""}{c.assignee ? ` · assigné à ${c.assignee}` : ""}</p>
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Action impossible"}</Alert>}
      <div className="flex flex-wrap gap-2">
        {c.status === "OPEN" && <Button loading={m.isPending} onClick={() => m.mutate({ a: "claim" })}>Prendre</Button>}
        {mine && ["IN_PROGRESS", "WAITING"].includes(c.status) && <><Button onClick={() => setOpen(true)}>Résoudre</Button><Button variant="ghost" onClick={() => m.mutate({ a: "release" })}>Relâcher</Button></>}
        {c.status === "PENDING_APPROVAL" && c.resolution?.by !== meId && <Button loading={m.isPending} onClick={() => m.mutate({ a: "approve" })}>Approuver la résolution</Button>}
        {c.status === "PENDING_APPROVAL" && c.resolution?.by === meId && <span className="text-sm text-slate-600">En attente d'un second administrateur (quatre yeux).</span>}
      </div>
      {open && (
        <form className="max-w-md space-y-2" onSubmit={(e) => { e.preventDefault(); m.mutate({ a: "resolve", body: { code, note } }); }}>
          <TextField label="Code de résolution" placeholder="ex. REFUNDED_MANUALLY" value={code} onChange={(e) => setCode(e.target.value)} required />
          <TextField label="Note (journalisée)" value={note} onChange={(e) => setNote(e.target.value)} required />
          <Button type="submit" loading={m.isPending} disabled={!code.trim() || !note.trim()}>Valider la résolution</Button>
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
      <PageTitle>Cas à traiter</PageTitle>
      <p className="text-sm text-slate-600">Anomalies de paiement et de livraison, remboursements dus (refus vendeur) et réclamations. Chaque action est journalisée.</p>
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> :
        q.data!.length === 0 ? <EmptyState title="Aucun cas ouvert" /> : <ul className="space-y-3">{q.data!.map((c) => <li key={c.id}><CaseCard c={c} meId={me.data?.id ?? ""} /></li>)}</ul>}
    </div>
  );
}
