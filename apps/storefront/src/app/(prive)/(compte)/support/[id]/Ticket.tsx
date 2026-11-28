"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type SupportTicketDetail, type TicketAction } from "@nakul/api-client";
import { formatDate, useApi } from "@nakul/ui";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Loading, Price, TextArea } from "@/ui";
import { DECISION_TYPE_LABEL, PRIORITY_LABEL, TICKET_TYPE_LABEL, priorityTone, remaining, statusTone } from "@/lib/support";

const has = (t: SupportTicketDetail, a: TicketAction) => t.actions.some((x) => x.action === a);

export function TicketView({ id }: { id: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["support", "ticket", id], queryFn: () => api.support.ticket(id), retry: false });

  const [body, setBody] = useState("");
  const [reasonAction, setReasonAction] = useState<"REOPEN" | "WITHDRAW" | null>(null);
  const [reason, setReason] = useState("");
  const [attachError, setAttachError] = useState("");

  const refresh = () => qc.invalidateQueries({ queryKey: ["support", "ticket", id] });

  const reply = useMutation({
    mutationFn: () => api.support.message(id, { body: body.trim() }),
    onSuccess: () => { setBody(""); void refresh(); },
  });
  const confirm = useMutation({ mutationFn: () => api.support.confirm(id), onSuccess: () => void refresh() });
  const act = useMutation({
    mutationFn: () => reasonAction === "REOPEN" ? api.support.reopen(id, reason.trim()) : api.support.withdraw(id, reason.trim()),
    onSuccess: () => { setReasonAction(null); setReason(""); void refresh(); },
  });

  if (q.isLoading) return <Loading />;
  if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title="Dossier introuvable" action={<Link href="/support" className="font-semibold text-ocean-700">Mes dossiers</Link>}>Il n'existe pas ou n'appartient pas à ce compte.</EmptyState>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const t = q.data!.ticket;

  const openAttachment = async (attId: string, filename: string) => {
    setAttachError("");
    try {
      const { attachment } = await api.support.attachment(id, attId);
      const bytes = Uint8Array.from(atob(attachment.dataBase64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: attachment.mime }));
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    } catch { setAttachError("Téléchargement impossible."); }
  };

  const canReply = has(t, "PARTY_REPLIED") || ["OPEN", "TRIAGE", "ASSIGNED", "UNDER_REVIEW", "ESCALATED", "REOPENED", "RESOLUTION_PROPOSED"].includes(t.status);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <p className="text-sm"><Link href="/support" className="font-semibold text-ocean-700">← Mes dossiers</Link></p>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-step-2 font-bold">{t.subject}</h1>
          <Badge tone={statusTone(t.status)}>{t.statusLabel}</Badge>
        </div>
        <p className="mt-1 text-sm text-ink-soft">Dossier <code>{t.uniqueCode}</code> · {TICKET_TYPE_LABEL[t.type]} · {t.categoryLabel} · ouvert le {formatDate(t.createdAt)}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={priorityTone(t.priority)}>Priorité {PRIORITY_LABEL[t.priority]}</Badge>
          {!t.firstResponseAt && !["RESOLVED", "CLOSED"].includes(t.status) && <span className="text-xs text-ink-mute">Objectif de résolution : {remaining(t.resolutionRemainingMs)}</span>}
          {t.resolutionBreached && <span className="text-xs font-semibold text-bad">Délai cible de résolution dépassé</span>}
        </div>
      </div>

      {reasonAction && (
        <Card className="space-y-3">
          <h2 className="font-display text-step-1 font-bold">{reasonAction === "REOPEN" ? "Rouvrir le dossier" : "Retirer ma demande"}</h2>
          <TextArea label="Motif (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} required />
          {act.error && <Alert tone="danger">{act.error instanceof ApiError ? act.error.message : "Opération impossible."}</Alert>}
          <div className="flex gap-2">
            <Button loading={act.isPending} disabled={reason.trim().length < 3} onClick={() => act.mutate()}>{reasonAction === "REOPEN" ? "Rouvrir" : "Retirer"}</Button>
            <Button variant="ghost" onClick={() => { setReasonAction(null); setReason(""); }}>Annuler</Button>
          </div>
        </Card>
      )}

      {t.order && (
        <Card className="space-y-2">
          <h2 className="font-display text-step-1 font-bold">Commande concernée</h2>
          <p className="text-sm">Commande <Link href={`/commandes/${t.order.orderId}`} className="font-semibold text-ocean-700 underline">{t.order.orderId}</Link> · passée le {formatDate(t.order.createdAt)} · <Price amount={t.order.totalMinor} currency={t.order.currency} size="sm" /></p>
          <p className="text-xs text-ink-mute">{t.order.stores.map((s) => s.name).join(", ")} · paiement {t.order.paymentStatus}</p>
        </Card>
      )}

      <Card className="space-y-4">
        <h2 className="font-display text-step-1 font-bold">Description</h2>
        <p className="whitespace-pre-line text-sm text-ink-soft">{t.description}</p>
      </Card>

      {t.decisions.length > 0 && (
        <Card className="space-y-4">
          <h2 className="font-display text-step-1 font-bold">Décisions</h2>
          <ul className="space-y-3">
            {t.decisions.map((d) => (
              <li key={d.id} className="rounded-ctl border border-line p-3 text-sm">
                <p className="font-semibold">{DECISION_TYPE_LABEL[d.type]}</p>
                <p className="mt-1 text-ink-soft">{d.rationale}</p>
                {d.refundMinor > 0 && <p className="mt-1"><Price amount={d.refundMinor} currency={d.currency} size="sm" /></p>}
                <p className="mt-1 text-xs text-ink-mute">
                  {d.execution.status === "EXECUTED" && d.execution.reference ? `Exécutée — référence ${d.execution.reference}` : d.execution.status === "PENDING" ? "Décidée — exécution en attente par nos équipes" : "Sans opération financière"}
                </p>
                {d.confirmation === "REQUIRED" && has(t, "CONFIRM") && (
                  <Button className="mt-2" loading={confirm.isPending} onClick={() => confirm.mutate()}>Je confirme la résolution proposée</Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-4">
        <h2 className="font-display text-step-1 font-bold">Échanges</h2>
        {t.messages.length === 0 ? (
          <p className="text-sm text-ink-mute">Aucun message pour le moment.</p>
        ) : (
          <ol className="space-y-4">
            {t.messages.map((msg) => (
              <li key={msg.id} className={`rounded-ctl p-3 text-sm ${msg.author.kind === "CUSTOMER" ? "bg-ocean-50" : "bg-mist"}`}>
                <p className="font-semibold text-ink">{msg.authorName} <span className="font-normal text-ink-mute">· {formatDate(msg.createdAt)}</span></p>
                <p className="mt-1 whitespace-pre-line text-ink-soft">{msg.body}</p>
                {msg.attachmentIds.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {msg.attachmentIds.map((aid) => {
                      const att = t.attachments.find((a) => a.id === aid);
                      return att ? <li key={aid}><button type="button" className="text-xs font-semibold text-ocean-700 underline" onClick={() => void openAttachment(aid, att.filename)}>{att.filename}</button></li> : null;
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
        {attachError && <Alert tone="danger">{attachError}</Alert>}
        {canReply ? (
          <form className="space-y-3 rounded-ctl bg-mist p-3" onSubmit={(e) => { e.preventDefault(); if (body.trim()) reply.mutate(); }}>
            <TextArea label="Votre message" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={4} hint={`${body.length}/4000 caractères.`} />
            {reply.error && <Alert tone="danger">{reply.error instanceof ApiError ? reply.error.message : "Envoi impossible."}</Alert>}
            <Button type="submit" loading={reply.isPending} disabled={!body.trim()}>Envoyer</Button>
          </form>
        ) : (
          <p className="text-sm text-ink-mute">Ce dossier est clos. Rouvrez-le si le problème persiste.</p>
        )}
      </Card>

      <div className="flex flex-wrap gap-2">
        {has(t, "WITHDRAW") && <Button variant="secondary" onClick={() => setReasonAction("WITHDRAW")}>Retirer ma demande</Button>}
        {t.canReopen && <Button variant="secondary" onClick={() => setReasonAction("REOPEN")}>Rouvrir le dossier</Button>}
      </div>
    </div>
  );
}
