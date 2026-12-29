import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, formatMoney, useApi } from "@nakul/ui";
import type { AdminCatalogRow } from "@nakul/api-client";
import { Page, QueryBoundary, ReasonDialog, errMsg, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { MODERATION } from "../lib/labels.js";
import { useCan } from "../lib/perm.js";

function Row({ p, canModerate }: { p: AdminCatalogRow; canModerate: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const m = useMutation({ mutationFn: (v: { d: "APPROVED" | "REJECTED"; note?: string }) => api.admin.moderate(p.id, v.d, v.note, p.updatedAt), onSuccess: () => { setRejecting(false); void qc.invalidateQueries({ queryKey: ["admin"] }); } });
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="font-semibold"><Link className="underline" to={`/catalogue/${p.id}`}>{p.title}</Link></p><p className="text-xs text-ink-mute">{p.storeName} · {p.category} · {formatMoney(p.priceMinor, p.currency)}</p></div>
        <Badge tone={MODERATION[p.moderation].tone}>{MODERATION[p.moderation].label}</Badge>
      </div>
      {p.description && <p className="text-sm text-ink-soft">{p.description}</p>}
      {p.incomplete && <Alert tone="info">Fiche incomplète : description de moins de 20 caractères.</Alert>}
      {m.error && !rejecting && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {canModerate && (
        <div className="flex gap-2">
          <Button loading={m.isPending && !rejecting} onClick={() => m.mutate({ d: "APPROVED" })}><Deco icon={ICONS.CheckCircle2} size={16} />Approuver</Button>
          <Button variant="danger" onClick={() => { m.reset(); setRejecting(true); }}><Deco icon={ICONS.XCircle} size={16} />Rejeter</Button>
        </div>
      )}
      <ReasonDialog open={rejecting} title={`Rejeter « ${p.title} »`} intro="Le motif est transmis au vendeur. Son contenu n'est pas modifié." label="Motif du rejet" confirmLabel="Confirmer le rejet" danger busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setRejecting(false); m.reset(); }} onConfirm={(note) => m.mutate({ d: "REJECTED", note })} />
    </Card>
  );
}

export function Moderation() {
  const api = useApi();
  const can = useCan();
  const q = useQuery({ queryKey: ["admin", "catalog", "queue"], queryFn: () => api.admin.catalog({ moderation: "PENDING", sort: "title", limit: 100 }), refetchInterval: 30_000 });
  return (
    <Page title="Modération" actions={<Link className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline" to="/catalogue"><Deco icon={ICONS.LayoutGrid} size={15} />Tout le catalogue</Link>}>
      <QueryBoundary q={q} title="Modération">{(d) => d.items.length === 0 ? <EmptyState title="Rien à modérer" /> : <ul className="space-y-3">{d.items.map((p) => <li key={p.id}><Row p={p} canModerate={can("catalog.moderate")} /></li>)}</ul>}</QueryBoundary>
    </Page>
  );
}
