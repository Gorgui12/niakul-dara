import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Badge, Card, STATE_LABEL, formatDate, formatMoney, paymentInfo, stateTone, useApi } from "@nakul/ui";
import { Page, QueryBoundary } from "../components/ui.js";
import { ACTOR_LABEL, NEXT_STEP } from "../lib/orders.js";
import { Actions, EarningsLine } from "./Orders.js";
import { Deco, ICONS } from "../components/icons.js";

export function OrderDetail() {
  const { id } = useParams();
  const api = useApi();
  const q = useQuery({ queryKey: ["seller", "order", id], queryFn: () => api.seller.order(id!), retry: false, refetchInterval: 15_000 });
  return (
    <Page title={`Colis ${id ?? ""}`} actions={<Link to="/commandes" className="text-sm font-semibold text-brand-700 underline">← Retour aux commandes</Link>}>
      <QueryBoundary q={q} title="Commande">
        {(o) => {
          const next = NEXT_STEP[o.state];
          const pay = paymentInfo(o.paymentStatus);
          return (
            <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
              <div className="space-y-4">
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm text-ink-mute">Commande {o.orderId} · {formatDate(o.createdAt)}</p></div><div className="flex gap-2"><Badge tone={stateTone(o.state)}>{STATE_LABEL[o.state]}</Badge><Badge tone={pay.tone}>{pay.label}</Badge></div></div>
                  {next && <p className="rounded-lg bg-mist px-3 py-2 text-sm"><strong>{next.who === "AUCUN" ? "Aucune action de votre part." : `Prochaine étape : ${next.who === "VENDEUR" ? "à vous" : next.who === "TRANSPORTEUR" ? "transporteur" : next.who === "CLIENT" ? "client" : "ÑAKUL DARA"}.`}</strong> {next.text}</p>}
                  <Actions o={o} />
                </Card>
                <Card>
                  <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.Package} size={19} className="text-brand-600" />Articles</h2>
                  <table className="w-full text-left text-sm"><caption className="sr-only">Articles du colis</caption><thead className="text-xs uppercase text-ink-mute"><tr><th className="py-1">Produit</th><th className="py-1 text-right">Qté</th><th className="py-1 text-right">Prix unitaire</th><th className="py-1 text-right">Total</th></tr></thead>
                    <tbody>{o.lines.map((l) => <tr key={l.productId} className="border-t border-slate-100"><td className="py-2">{l.title}</td><td className="tabular py-2 text-right">{l.quantity}</td><td className="tabular py-2 text-right">{formatMoney(l.unitMinor)}</td><td className="tabular py-2 text-right">{formatMoney(l.unitMinor * l.quantity)}</td></tr>)}</tbody></table>
                </Card>
                <Card>
                  <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.History} size={19} className="text-brand-600" />Historique</h2>
                  <ol className="space-y-2 border-l-2 border-brand-100 pl-4">
                    {o.history.map((h, i) => <li key={i}><p className="text-sm font-medium">{STATE_LABEL[h.state]}</p><p className="text-xs text-ink-mute">{formatDate(h.at)} · {ACTOR_LABEL[h.actor] ?? h.actor}{h.note ? ` · « ${h.note} »` : ""}</p></li>)}
                  </ol>
                </Card>
              </div>
              <div className="space-y-4">
                <Card className="space-y-2 text-sm">
                  <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.Wallet} size={19} className="text-brand-600" />Montants</h2>
                  <p className="flex justify-between"><span>Produits</span><span className="tabular font-medium">{formatMoney(o.subtotalMinor)}</span></p>
                  <p className="flex justify-between text-ink-soft"><span>Livraison payée par le client</span><span className="tabular">{formatMoney(o.deliveryMinor)}</span></p>
                  <p className="text-xs text-ink-mute">D'après le registre comptable actuel, les frais de livraison reviennent à la plateforme et ne sont pas inclus dans votre part.</p>
                  <hr />
                  {o.earnings.basis === "NONE" ? <p className="text-ink-mute">Aucun gain pour ce colis (refusé, remboursé ou annulé).</p> : (
                    <>
                      <p className="flex justify-between"><span>Commission plateforme</span><span className="tabular">− {formatMoney(o.earnings.commissionMinor)}</span></p>
                      <p className="flex justify-between text-base"><EarningsLine o={o} /></p>
                      {o.earnings.basis === "ESTIMATE" && <p className="text-xs text-amber-900">Estimation : calculée avec le taux actuel. Le montant définitif est enregistré à la livraison.</p>}
                    </>
                  )}
                </Card>
                <Card className="space-y-1 text-sm">
                  <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.MapPin} size={19} className="text-brand-600" />Destinataire</h2>
                  {o.ship ? <><p>{o.ship.fullName}</p><p>{o.ship.phone}</p><p>{o.ship.line}, {o.ship.city}</p><p className="pt-1 text-xs text-ink-mute">Utilisez ces coordonnées uniquement pour préparer et remettre ce colis.</p></> : <p className="text-ink-mute">Masquées : la commande est clôturée.</p>}
                </Card>
                {o.claims.length > 0 && (
                  <Card className="space-y-2 text-sm"><h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.Flag} size={18} className="text-brand-600" />Réclamation</h2>
                    {o.claims.map((c) => <p key={c.id}>« {c.reason} » <span className="text-xs text-ink-mute">({formatDate(c.createdAt)})</span></p>)}
                    <p className="text-xs text-ink-mute">Traitée par l'équipe ÑAKUL DARA. <Link className="underline" to="/reclamations">Toutes les réclamations</Link></p></Card>
                )}
              </div>
            </div>
          );
        }}
      </QueryBoundary>
    </Page>
  );
}
