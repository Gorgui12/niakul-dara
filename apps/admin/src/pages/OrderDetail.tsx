import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, STATE_LABEL, formatMoney, paymentInfo, stateTone, useApi } from "@nakul/ui";
import { Page, QueryBoundary, ReasonDialog, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime, duration } from "../lib/fmt.js";

export function OrderDetail() {
  const { id = "" } = useParams();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "order", id], queryFn: () => api.admin.order(id) });
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const m = useMutation({ mutationFn: (reason: string) => api.admin.escalate(id, reason), onSuccess: () => { setOpen(false); setDone(true); void qc.invalidateQueries({ queryKey: ["admin"] }); } });
  return (
    <Page title="Détail de la commande" actions={<Link className="text-sm underline" to="/commandes">← Commandes</Link>}>
      <QueryBoundary q={q} title="Détail de la commande">{(o) => {
        const pay = o.payment;
        const money = (n: number) => formatMoney(n, o.currency);
        return (
          <>
            <Card className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-xl font-bold"><Deco icon={ICONS.ShoppingBag} size={20} className="text-brand-600" />{o.id}</h2><span className="tabular text-lg font-bold">{money(o.totalMinor)}</span></div>
              <p className="text-sm text-ink-soft">Créée le {dateTime(o.createdAt)}</p>
              {o.buyer.masked
                ? <p className="text-sm text-ink-mute">Données du client masquées : votre rôle n'y donne pas accès.</p>
                : <p className="text-sm">{o.buyer.name} · {o.buyer.email}{o.buyer.address ? ` · ${o.buyer.address.fullName}, ${o.buyer.address.phone}, ${o.buyer.address.line}, ${o.buyer.address.city}` : ""}</p>}
              {o.problems.length > 0 && <Alert tone="danger"><ul className="list-disc pl-5">{o.problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
              {done && <Alert tone="success">Escalade enregistrée : un cas a été ouvert dans « Cas à traiter ». Aucun statut de commande n'a été modifié.</Alert>}
              {o.canEscalate && <div><Button variant="secondary" onClick={() => { m.reset(); setDone(false); setOpen(true); }}><Deco icon={ICONS.LifeBuoy} size={16} />Escalader au support</Button></div>}
            </Card>
            <ReasonDialog open={open} title="Escalader cette commande" intro="Crée un cas pour l'équipe concernée. Cette action ne change aucun statut." label="Raison de l'escalade" minLength={5} confirmLabel="Escalader" busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setOpen(false); m.reset(); }} onConfirm={(r) => m.mutate(r)} />
            <Section title="Paiement" hint="Le statut vient du prestataire (webhook signé), jamais du navigateur du client.">
              {!pay ? <p className="text-sm text-ink-mute">Aucun paiement lié.</p> : (
                <Card className="space-y-1 p-4 text-sm">
                  <p><Badge tone={paymentInfo(pay.status).tone}>{paymentInfo(pay.status).label}</Badge> · montant attendu {money(pay.amountMinor)}</p>
                  {pay.providerReference && <p>Référence {pay.provider} : <code>{pay.providerReference}</code> · capturé {pay.capturedMinor === null || pay.capturedMinor === undefined ? "—" : money(pay.capturedMinor)} · remboursé {money(pay.refundedMinor ?? 0)}</p>}
                  {pay.anomalies.map((a) => <Alert key={a.id} tone="warning">{a.kind} : {a.detail}</Alert>)}
                </Card>
              )}
            </Section>
            <Section title="Colis">
              <ul className="space-y-3">
                {o.parcels.map((p) => (
                  <li key={p.id}><Card className="space-y-1 p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{p.id} · <Link className="underline" to={`/boutiques/${p.store.id}`}>{p.store.name}</Link></p><span className="flex items-center gap-2"><Badge tone={stateTone(p.state)}>{STATE_LABEL[p.state]}</Badge>{p.delayed && <Badge tone="danger">En retard</Badge>}</span></div>
                    <ul className="text-ink-soft">{p.lines.map((l) => <li key={l.productId}>{l.quantity} × {l.title} — {money(l.unitMinor)}</li>)}</ul>
                    <p className="text-xs text-ink-mute">Sous-total {money(p.subtotalMinor)} · livraison {money(p.deliveryMinor)} · stock réservé : {p.reservations} réservation(s) · dans cet état depuis {duration(Date.now() - p.sinceAt)} · {p.settled ? "règlement enregistré" : "non réglé"}</p>
                  </Card></li>
                ))}
              </ul>
            </Section>
            <Section title="Chronologie" hint="Uniquement les événements réellement enregistrés.">
              <ol className="space-y-2">{o.timeline.map((e, i) => <li key={i} className="rounded-lg border border-slate-200 bg-white p-3 text-sm"><span className="text-xs text-ink-mute">{dateTime(e.at)}{e.actor ? ` · ${e.actor}` : ""}</span><p>{e.label}</p></li>)}</ol>
            </Section>
            {o.ledger && (
              <Section title="Écritures du registre" hint="Le registre ne porte pas d'horodatage : les écritures sont listées sans date.">
                {o.ledger.length === 0 ? <p className="text-sm text-ink-mute">Aucune écriture pour cette commande.</p> : (
                  <ul className="space-y-2 text-sm">{o.ledger.map((t) => <li key={t.id} className="rounded-lg border border-slate-200 bg-white p-3"><p className="font-medium">{t.description}</p><p className="text-xs text-ink-mute">{t.postings.map((x) => `${x.side === "DEBIT" ? "Débit" : "Crédit"} ${x.account} ${money(x.amountMinor)}`).join(" · ")}</p></li>)}</ul>
                )}
              </Section>
            )}
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
