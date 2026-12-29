import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type DecisionType, type TicketAction } from "@nakul/api-client";
import { Alert, Badge, Button, Card, formatDate, formatMoney, SelectField, TextArea, TextField, useApi, useMe } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS, iconForText } from "../components/icons.js";
import { DECISION_EXECUTION, DECISION_TYPE, TICKET_PRIORITY, TICKET_TYPE } from "../lib/labels.js";

const DECISIONS: DecisionType[] = ["NONE", "GESTURE", "REPLACEMENT", "REPAIR", "RETURN", "REFUND_PARTIAL", "REFUND_FULL", "REJECT"];
const isRefund = (t: DecisionType) => t === "REFUND_PARTIAL" || t === "REFUND_FULL";

export function SupportTicket() {
  const { id = "" } = useParams<{ id: string }>();
  const api = useApi();
  const me = useMe();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "support", "ticket", id], queryFn: () => api.admin.support.ticket(id), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "support", "ticket", id] });

  const [pending, setPending] = useState<{ action: TicketAction; label: string; needsMessage: boolean; needsReason: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const [reason, setReason] = useState("");
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);

  const perms = new Set(me.data?.permissions ?? []);
  const canFinance = perms.has("finance.view");
  const canHandle = perms.has("cases.handle");

  const assign = useMutation({ mutationFn: () => api.admin.support.assign(id), onSuccess: () => void refresh() });
  const runAction = useMutation({
    mutationFn: () => api.admin.support.action(id, pending!.action, { ...(message ? { message } : {}), ...(reason ? { reason } : {}) }),
    onSuccess: () => { setPending(null); setMessage(""); setReason(""); void refresh(); },
  });
  const escalate = useMutation({ mutationFn: () => api.admin.support.escalate(id, reason.trim()), onSuccess: () => { setReason(""); setEscalateOpen(false); void refresh(); } });
  const [dType, setDType] = useState<DecisionType>("GESTURE");
  const [rationale, setRationale] = useState("");
  const [refund, setRefund] = useState("");
  const recordDecision = useMutation({
    mutationFn: () => api.admin.support.decision(id, {
      type: dType, rationale: rationale.trim(),
      ...(isRefund(dType) ? { refundMinor: Number(refund) || 0 } : {}),
    }),
    onSuccess: () => { setDecisionOpen(false); setRationale(""); setRefund(""); void refresh(); },
  });
  const approve = useMutation({ mutationFn: (decisionId: string) => api.admin.support.approveDecision(id, decisionId), onSuccess: () => void refresh() });
  const [execRef, setExecRef] = useState<Record<string, string>>({});
  const execute = useMutation({ mutationFn: (decisionId: string) => api.admin.support.executeDecision(id, decisionId, (execRef[decisionId] ?? "").trim()), onSuccess: () => void refresh() });

  return (
    <Page title="Dossier de support">
      <p className="text-sm"><Link className="text-brand-700 underline" to="/support">← File de support</Link></p>
      <QueryBoundary q={q} title="Dossier de support">
        {(d) => {
          const t = d.ticket;
          return (
            <div className="space-y-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold">{t.subject}</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    {t.sensitive && <Badge tone="danger">Sensible</Badge>}
                    <Badge tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].label}</Badge>
                    <Badge tone={t.resolutionBreached ? "danger" : "neutral"}>{t.statusLabel}</Badge>
                  </div>
                </div>
                <p className="mt-1 text-sm text-ink-mute">{t.uniqueCode} · {TICKET_TYPE[t.type]} · {t.categoryLabel} · ouvert le {formatDate(t.createdAt)} par {t.authorName}{t.assignee ? ` · suivi par ${t.assignee.name}` : " · non attribué"}</p>
                {t.orderId && <p className="mt-1 text-sm">Commande <Link className="text-brand-700 underline" to={`/commandes/${t.orderId}`}>{t.orderId}</Link></p>}
              </div>

              {canHandle && (
                <div className="flex flex-wrap gap-2">
                  {!t.assignee && <Button loading={assign.isPending} onClick={() => assign.mutate()}><Deco icon={ICONS.Hand} size={16} />Me l'attribuer</Button>}
                  {!escalateOpen && !pending && <Button variant="secondary" onClick={() => setEscalateOpen(true)}><Deco icon={ICONS.LifeBuoy} size={16} />Escalader au niveau supérieur</Button>}
                  {!decisionOpen && !pending && <Button variant="secondary" onClick={() => setDecisionOpen(true)}><Deco icon={ICONS.Scale} size={16} />Enregistrer une décision</Button>}
                </div>
              )}

              {escalateOpen && (
                <Card className="space-y-3">
                  <h3 className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.LifeBuoy} size={17} className="text-brand-600" />Escalader le dossier</h3>
                  <TextArea label="Raison de l'escalade" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} required hint="Cette raison est journalisée et transmise au niveau supérieur." />
                  {escalate.error && <Alert tone="danger">{errMsg(escalate.error)}</Alert>}
                  <div className="flex gap-2"><Button loading={escalate.isPending} disabled={reason.trim().length < 3} onClick={() => escalate.mutate()}><Deco icon={ICONS.Send} size={16} />Confirmer l'escalade</Button><Button variant="ghost" onClick={() => { setEscalateOpen(false); setReason(""); }}><Deco icon={ICONS.X} size={16} />Annuler</Button></div>
                </Card>
              )}

              {pending && (
                <Card className="space-y-3">
                  <h3 className="font-semibold">{pending.label}</h3>
                  {pending.needsMessage && <TextArea label="Message au client concerné (obligatoire)" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} rows={4} required />}
                  {pending.needsReason && <TextArea label="Motif interne (obligatoire)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} required />}
                  {runAction.error && <Alert tone="danger">{errMsg(runAction.error)}</Alert>}
                  <div className="flex gap-2">
                    <Button loading={runAction.isPending} disabled={(pending.needsMessage && !message.trim()) || (pending.needsReason && reason.trim().length < 3)} onClick={() => runAction.mutate()}><Deco icon={ICONS.Check} size={16} />Confirmer</Button>
                    <Button variant="ghost" onClick={() => { setPending(null); setMessage(""); setReason(""); }}><Deco icon={ICONS.X} size={16} />Annuler</Button>
                  </div>
                </Card>
              )}

              {decisionOpen && (
                <Card className="space-y-3">
                  <h3 className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.Scale} size={17} className="text-brand-600" />Nouvelle décision</h3>
                  <SelectField label="Type de décision" value={dType} onChange={(e) => setDType(e.target.value as DecisionType)}>
                    {DECISIONS.map((x) => <option key={x} value={x}>{DECISION_TYPE[x]}</option>)}
                  </SelectField>
                  {isRefund(dType) && (
                    <>
                      {!canFinance && <Alert tone="warning">Seul un responsable financier peut décider d'un remboursement : le serveur refusera cette décision.</Alert>}
                      <TextField label="Montant du remboursement (FCFA)" type="number" value={refund} onChange={(e) => setRefund(e.target.value)} required />
                    </>
                  )}
                  <TextArea label="Motif de la décision (obligatoire)" value={rationale} onChange={(e) => setRationale(e.target.value)} maxLength={1000} rows={4} required hint="Au moins 5 caractères. Conservé dans le dossier et le journal d'audit." />
                  {recordDecision.error && <Alert tone="danger">{errMsg(recordDecision.error)}</Alert>}
                  <div className="flex gap-2">
                    <Button loading={recordDecision.isPending} disabled={rationale.trim().length < 5 || (isRefund(dType) && (!canFinance || Number(refund) <= 0))} onClick={() => recordDecision.mutate()}><Deco icon={ICONS.Save} size={16} />Enregistrer la décision</Button>
                    <Button variant="ghost" onClick={() => setDecisionOpen(false)}><Deco icon={ICONS.X} size={16} />Annuler</Button>
                  </div>
                </Card>
              )}

              {t.order && (
                <Section title="Commande concernée">
                  <Card className="text-sm">
                    <p>Commande <Link className="text-brand-700 underline" to={`/commandes/${t.order.orderId}`}>{t.order.orderId}</Link> · client {t.order.buyerName} · {formatMoney(t.order.totalMinor, t.order.currency)} · paiement {t.order.paymentStatus}</p>
                    <p className="mt-1 text-xs text-ink-mute">{t.order.stores.map((s) => s.name).join(", ")} · colis : {t.order.parcels.map((p) => `${p.id} (${p.state})`).join(", ")}</p>
                  </Card>
                </Section>
              )}

              <Section title="Description">
                <Card><p className="whitespace-pre-line text-sm">{t.description}</p></Card>
              </Section>

              {t.decisions.length > 0 && (
                <Section title="Décisions">
                  <ul className="space-y-3">
                    {t.decisions.map((dec) => (
                      <li key={dec.id}>
                        <Card className="space-y-2 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-semibold">{DECISION_TYPE[dec.type]}{dec.refundMinor > 0 ? ` · ${formatMoney(dec.refundMinor, dec.currency)}` : ""}</p>
                            <Badge tone={DECISION_EXECUTION[dec.execution.status].tone}>{DECISION_EXECUTION[dec.execution.status].label}</Badge>
                          </div>
                          <p className="text-ink-soft">{dec.rationale}</p>
                          <p className="text-xs text-ink-mute">Par {dec.author.name} le {formatDate(dec.at)}{dec.requiresApproval ? dec.approval ? ` · validée par ${dec.approval.by.name}` : " · seconde validation requise" : ""}</p>
                          {dec.execution.reference && <p className="text-xs text-ink-mute">Référence d'exécution : <code>{dec.execution.reference}</code></p>}
                          {canHandle && dec.requiresApproval && !dec.approval && (
                            <Button loading={approve.isPending} onClick={() => approve.mutate(dec.id)}><Deco icon={ICONS.CheckCircle2} size={16} />Valider (double contrôle)</Button>
                          )}
                          {canHandle && dec.execution.status === "PENDING" && (!dec.requiresApproval || dec.approval) && (
                            <div className="flex flex-wrap items-end gap-2">
                              <TextField label="Référence de l'opération" value={execRef[dec.id] ?? ""} onChange={(e) => setExecRef({ ...execRef, [dec.id]: e.target.value })} />
                              <Button loading={execute.isPending} disabled={(execRef[dec.id] ?? "").trim().length < 2} onClick={() => execute.mutate(dec.id)}><Deco icon={ICONS.Save} size={16} />Enregistrer l'exécution</Button>
                            </div>
                          )}
                        </Card>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              <Section title="Échanges et historique">
                <ol className="space-y-3">
                  {t.messages.map((m) => (
                    <li key={m.id}>
                      <Card className="space-y-1 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold">{m.authorName} <span className="font-normal text-ink-mute">· {formatDate(m.createdAt)}</span></p>
                          {m.visibility === "INTERNAL" && <Badge tone="warning">Note interne</Badge>}
                        </div>
                        <p className="whitespace-pre-line text-ink-soft">{m.body}</p>
                        {m.attachmentIds.length > 0 && <p className="text-xs text-ink-mute">{m.attachmentIds.length} pièce(s) jointe(s)</p>}
                      </Card>
                    </li>
                  ))}
                </ol>
                {t.attachments.length > 0 && (
                  <Card>
                    <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Deco icon={ICONS.FileText} size={15} className="text-brand-600" />Pièces jointes</p>
                    <ul className="text-xs text-ink-mute">
                      {t.attachments.map((a) => <li key={a.id}>{a.filename} · {Math.round(a.size / 1024)} Ko · {a.digestAlgo}:{a.digest.slice(0, 12)}…</li>)}
                    </ul>
                  </Card>
                )}
              </Section>

              {canHandle && t.actions.length > 0 && (
                <Section title="Actions de traitement" hint="Chaque action est contrôlée par le serveur selon le statut et votre rôle.">
                  <div className="flex flex-wrap gap-2">
                    {t.actions.filter((a) => a.action !== "ESCALATE").map((a) => (
                      <Button key={a.action} variant="secondary" onClick={() => { setPending({ action: a.action, label: a.label, needsMessage: a.requiresMessage, needsReason: a.requiresReason }); setMessage(""); setReason(""); }}><Deco icon={iconForText(a.label, ICONS.Check)} size={16} />{a.label}</Button>
                    ))}
                  </div>
                </Section>
              )}

              {runAction.isSuccess && <Confirmed onClose={() => runAction.reset()}>Action appliquée par le serveur.</Confirmed>}
              {assign.isSuccess && <Confirmed onClose={() => assign.reset()}>Dossier attribué.</Confirmed>}
            </div>
          );
        }}
      </QueryBoundary>
    </Page>
  );
}
