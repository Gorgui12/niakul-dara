import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, formatMoney, useApi } from "@nakul/ui";
import { Page, QueryBoundary, ReasonDialog, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { MODERATION } from "../lib/labels.js";

export function ProductDetail() {
  const { id = "" } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "product", id], queryFn: () => api.admin.product(id) });
  const [rejecting, setRejecting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: { d: "APPROVED" | "REJECTED"; note?: string; at: number }) => api.admin.moderate(id, v.d, v.note, v.at),
    onSuccess: (_p, v) => { setRejecting(false); setDone(v.d === "APPROVED" ? "Produit approuvé." : "Produit rejeté : le motif est transmis au vendeur."); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  return (
    <Page title="Fiche produit" actions={<Link className="text-sm underline" to="/catalogue">← Catalogue</Link>}>
      <QueryBoundary q={q} title="Fiche produit">{(d) => {
        const p = d.product;
        return (
          <>
            <Card className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-xl font-bold">{p.title}</h2><p className="text-sm text-ink-soft"><Link className="underline" to={`/boutiques/${d.store.id}`}>{d.store.name}</Link> · {p.category} · <span className="tabular">{formatMoney(p.priceMinor, p.currency)}</span> · SKU {p.sku || "—"}</p></div><Badge tone={MODERATION[p.moderation].tone}>{MODERATION[p.moderation].label}</Badge></div>
              <p className="whitespace-pre-line text-sm">{p.description || "Aucune description."}</p>
              {p.dimensionsMm && <p className="text-xs text-ink-mute">Dimensions : {p.dimensionsMm.length} × {p.dimensionsMm.width} × {p.dimensionsMm.height} mm</p>}
              <p className="text-xs text-ink-mute">Stock disponible : {p.available} · modifié {dateTime(p.updatedAt)} · {p.images.length} photo{p.images.length > 1 ? "s" : ""}</p>
              {p.images.length > 0 && (
                <ul className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4" aria-label="Photos du produit">
                  {p.images.map((img, i) => (
                    <li key={img.url} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                      <img src={img.url} alt={img.alt || `${p.title} — photo ${i + 1}`} loading="lazy" className="aspect-square w-full object-cover" />
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm">{p.visibility.live ? "Visible sur la boutique." : `Non visible : ${p.visibility.reasons.join(" ")}`}</p>
              {p.moderationNote && <Alert tone="warning">Motif enregistré : {p.moderationNote}</Alert>}
              {done && <Alert tone="success">{done}</Alert>}
              {m.error && !rejecting && <Alert tone="danger">{errMsg(m.error)}</Alert>}
              {d.canModerate ? (
                <div className="flex gap-2">
                  {p.moderation !== "APPROVED" && <Button loading={m.isPending && !rejecting} onClick={() => { setDone(null); m.mutate({ d: "APPROVED", at: p.updatedAt }); }}><Deco icon={ICONS.CheckCircle2} size={16} />Approuver</Button>}
                  {p.moderation !== "REJECTED" && <Button variant="danger" onClick={() => { setDone(null); m.reset(); setRejecting(true); }}><Deco icon={ICONS.XCircle} size={16} />Rejeter (demander une correction)</Button>}
                </div>
              ) : <p className="text-xs text-ink-mute">Consultation seule : votre rôle ne permet pas de modérer.</p>}
            </Card>
            <ReasonDialog open={rejecting} title="Rejeter ce produit" intro="Le contenu du vendeur n'est pas modifié. Le motif lui est transmis ; en corrigeant sa fiche, il la soumet à nouveau." label="Motif du rejet" confirmLabel="Confirmer le rejet" danger busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setRejecting(false); m.reset(); }} onConfirm={(note) => m.mutate({ d: "REJECTED", note, at: p.updatedAt })} />
            <Section title="Historique de modération">
              {d.history.length === 0 ? <p className="text-sm text-ink-mute">Aucune décision enregistrée.</p> : (
                <ol className="space-y-2">{d.history.map((e) => <li key={e.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm"><p className="font-medium">{e.decision === "APPROVED" ? "Approuvé" : "Rejeté"} <span className="font-normal text-ink-mute">· était : {MODERATION[e.from].label}</span></p><p className="text-xs text-ink-mute">{dateTime(e.at)} par {e.actorName}</p>{e.note && <p className="mt-1">Motif : {e.note}</p>}</li>)}</ol>
              )}
            </Section>
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
