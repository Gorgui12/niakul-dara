import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type TicketAction } from "@nakul/api-client";
import { Alert, Badge, Button, Card, formatDate, TextArea, useApi } from "@nakul/ui";
import { Page, QueryBoundary } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PRIORITY_LABEL, priorityTone, statusTone } from "../lib/support.js";

export function SupportTicket() {
  const { id = "" } = useParams<{ id: string }>();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["seller", "support", id], queryFn: () => api.seller.support.ticket(id), retry: false });
  const [body, setBody] = useState("");
  const [reason, setReason] = useState("");
  const [escalating, setEscalating] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["seller", "support", id] });
  const reply = useMutation({ mutationFn: () => api.seller.support.message(id, body.trim()), onSuccess: () => { setBody(""); void refresh(); } });
  const escalate = useMutation({ mutationFn: () => api.seller.support.escalate(id, reason.trim()), onSuccess: () => { setReason(""); setEscalating(false); void refresh(); } });

  return (
    <Page title="Dossier de support">
      <p className="text-sm"><Link className="text-brand-700 underline" to="/reclamations">← Réclamations et support</Link></p>
      <QueryBoundary q={q} title="Dossier de support">
        {(d) => {
          const t = d.ticket;
          const canEscalate = t.actions.some((a) => (a.action as TicketAction) === "ESCALATE");
          const canReply = t.actions.some((a) => a.action === "PARTY_REPLIED");
          return (
            <div className="space-y-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold">{t.subject}</h2><Badge tone={statusTone(t.status)}>{t.statusLabel}</Badge></div>
                <p className="mt-1 text-sm text-ink-mute">Dossier {t.uniqueCode} · {t.categoryLabel} · ouvert le {formatDate(t.createdAt)} · <Badge tone={priorityTone(t.priority)}>Priorité {PRIORITY_LABEL[t.priority]}</Badge></p>
                {t.orderId && <p className="mt-1 text-sm">Commande <Link className="text-brand-700 underline" to={`/commandes/${t.orderId}`}>{t.orderId}</Link></p>}
              </div>

              <Card className="space-y-2"><p className="text-sm whitespace-pre-line">{t.description}</p></Card>

              <Card className="space-y-4">
                <h3 className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.MessagesSquare} size={17} className="text-brand-600" />Échanges</h3>
                {t.messages.length === 0 ? <p className="text-sm text-ink-mute">Aucun message.</p> : (
                  <ol className="space-y-3">{t.messages.map((m) => (
                    <li key={m.id} className={`rounded-lg p-3 text-sm ${m.author.kind === "SELLER" ? "bg-brand-50" : "bg-mist"}`}>
                      <p className="font-semibold">{m.authorName} <span className="font-normal text-ink-mute">· {formatDate(m.createdAt)}</span></p>
                      <p className="mt-1 whitespace-pre-line text-ink-soft">{m.body}</p>
                    </li>
                  ))}</ol>
                )}
                {canReply && (
                  <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) reply.mutate(); }}>
                    <TextArea label="Votre réponse au support" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={4} hint="Votre réponse est transmise au support. Elle ne remplace pas une décision, qui reste prise par l'équipe." />
                    {reply.error && <Alert tone="danger">{reply.error instanceof ApiError ? reply.error.message : "Envoi impossible."}</Alert>}
                    <Button type="submit" loading={reply.isPending} disabled={!body.trim()}><Deco icon={ICONS.Send} size={16} />Envoyer</Button>
                  </form>
                )}
                {canEscalate && (escalating ? (
                  <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) escalate.mutate(); }}>
                    <TextArea label="Raison de la demande d'intervention" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} required />
                    {escalate.error && <Alert tone="danger">{escalate.error instanceof ApiError ? escalate.error.message : "Demande impossible."}</Alert>}
                    <div className="flex gap-2"><Button type="submit" loading={escalate.isPending} disabled={reason.trim().length < 3}><Deco icon={ICONS.Send} size={16} />Envoyer la demande</Button><Button variant="ghost" type="button" onClick={() => { setEscalating(false); setReason(""); }}><Deco icon={ICONS.X} size={16} />Annuler</Button></div>
                  </form>
                ) : (
                  <Button variant="secondary" onClick={() => setEscalating(true)}><Deco icon={ICONS.LifeBuoy} size={16} />Demander l'intervention du support</Button>
                ))}
              </Card>
            </div>
          );
        }}
      </QueryBoundary>
    </Page>
  );
}
