"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type Order, type Parcel } from "@nakul/api-client";
import { STATE_LABEL, formatDate, paymentInfo, stateTone, useApi } from "@nakul/ui";
import { track, trackPurchaseOnce } from "@/lib/analytics";
import { HAPPY_PATH, STATE_HELP, progress } from "@/lib/orders";
import { Alert, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Loading, Price, TextArea, cx } from "@/ui";

export function OrdersPage() {
  const api = useApi();
  const q = useQuery({ queryKey: ["orders"], queryFn: () => api.orders() });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data!.length === 0) return <EmptyState title="Aucune commande pour le moment" action={<ButtonLink href="/categories">Découvrir les produits</ButtonLink>}>Vos commandes et leur suivi apparaîtront ici.</EmptyState>;
  return (
    <div>
      <h1 className="mb-6 font-display text-step-2 font-bold">Mes commandes</h1>
      <ul className="space-y-3">
        {q.data!.map((o) => {
          const pay = paymentInfo(o.paymentStatus);
          return (
            <li key={o.id}>
              <Link href={`/commandes/${o.id}`} className="block rounded-panel border border-line bg-white p-4 no-underline hover:border-ocean-400">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display font-semibold text-ink">Commande {o.id}</span>
                  <Badge tone={pay.tone}>{pay.label}</Badge>
                </div>
                <div className="mt-1 flex items-center justify-between text-sm text-ink-soft"><span>{formatDate(o.createdAt)}</span><Price amount={o.totalMinor} currency={o.currency} size="sm" /></div>
                <p className="mt-2 text-xs"><Link href={`/support/nouveau?orderId=${o.id}`} className="font-semibold text-ocean-700 underline">Signaler un problème</Link></p>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PaymentPanel({ order }: { order: Order }) {
  const api = useApi();
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => api.config() });
  const sim = useMutation({
    mutationFn: (outcome: "success" | "failure") => api.dev.simulatePayment(order.id, outcome),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["order", order.id] }); void qc.invalidateQueries({ queryKey: ["orders"] }); },
  });
  const pay = paymentInfo(order.paymentStatus);
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2"><h2 className="font-display text-step-1 font-bold">Paiement</h2><Badge tone={pay.tone}>{pay.label}</Badge></div>
      {order.paymentStatus === "PENDING" && (
        <>
          <p className="text-sm text-ink-soft">Votre commande n'est <strong>pas encore payée</strong>. Elle ne sera confirmée qu'à réception de la confirmation du prestataire de paiement : revenir sur cette page ne suffit pas. Cette page se met à jour toute seule.</p>
          {cfg.data?.testMode ? (
            <div className="space-y-2 rounded-ctl bg-warn-bg p-3">
              <p className="text-xs font-semibold text-warn">MODE TEST : simule la notification que le prestataire enverrait au serveur.</p>
              {sim.error && <Alert tone="danger">{sim.error instanceof ApiError ? sim.error.message : "Simulation impossible"}</Alert>}
              <div className="flex flex-wrap gap-2">
                <Button loading={sim.isPending} onClick={() => sim.mutate("success")}>Simuler un paiement réussi</Button>
                <Button variant="secondary" loading={sim.isPending} onClick={() => sim.mutate("failure")}>Simuler un échec</Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-mute">Référence de paiement : <code>{order.paymentReference}</code></p>
          )}
        </>
      )}
      {order.paymentStatus === "SUCCEEDED" && <p className="text-sm font-semibold text-ok">Paiement confirmé par le prestataire.</p>}
      {(order.paymentStatus === "FAILED" || order.paymentStatus === "EXPIRED") && <p className="text-sm text-bad">Le paiement n'a pas abouti : le stock a été libéré. Vous pouvez repasser commande depuis le panier.</p>}
    </Card>
  );
}

function ClaimForm({ parcel }: { parcel: Parcel }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const m = useMutation({ mutationFn: () => api.openClaim(parcel.id, reason), onSuccess: () => track("return_request", { parcel_id: parcel.id }) });
  if (m.isSuccess) return <Alert tone="success" title="Demande enregistrée">Notre équipe l'examine. Une demande n'implique pas automatiquement un remboursement : la décision dépend des conditions de retour.</Alert>;
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Signaler un problème ou demander un retour</Button>;
  return (
    <form className="space-y-3 rounded-ctl bg-mist p-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) m.mutate(); }}>
      {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Envoi impossible. Réessayez."}</Alert>}
      <TextArea label="Décrivez le problème (produit concerné, état, ce que vous attendez)" hint={<>Voir les <Link href="/retours-remboursements" className="font-semibold underline">conditions de retour et de remboursement</Link>.</>} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} required />
      <div className="flex gap-2"><Button type="submit" loading={m.isPending} disabled={!reason.trim()}>Envoyer</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button></div>
    </form>
  );
}

function ParcelCard({ p, currency }: { p: Parcel; currency: string }) {
  const prog = progress(p.state);
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-step-1 font-bold">Colis de {p.store}</h2>
        <Badge tone={stateTone(p.state)}>{STATE_LABEL[p.state]}</Badge>
      </div>
      {STATE_HELP[p.state] && <p className="text-sm text-ink-soft">{STATE_HELP[p.state]}</p>}
      {prog && (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-mist-deep" role="progressbar" aria-valuemin={1} aria-valuemax={prog.total} aria-valuenow={prog.step} aria-label="Avancement du colis"><div className="h-full rounded-full bg-ocean-600" style={{ width: `${(prog.step / prog.total) * 100}%` }} /></div>
          <p className="mt-1 text-xs text-ink-mute">Étape {prog.step} sur {HAPPY_PATH.length}</p>
        </div>
      )}
      <ul className="divide-y divide-line text-sm">{p.lines.map((l) => <li key={l.productId} className="flex justify-between gap-3 py-2"><span>{l.quantity} × {l.title}</span><Price amount={l.unitMinor * l.quantity} currency={currency} size="sm" /></li>)}</ul>
      <div>
        <p className="mb-2 text-sm font-semibold">Historique enregistré</p>
        <ol className="space-y-3 border-l-2 border-line pl-4 text-sm" aria-label="Historique du colis">
          {p.history.map((h, i, a) => (
            <li key={i} className="relative">
              <span aria-hidden className={cx("absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full", i === a.length - 1 ? "bg-ocean-600" : "bg-line-strong")} />
              <span className="font-semibold">{STATE_LABEL[h.state]}</span> <span className="text-ink-mute">· {formatDate(h.at)}</span>
            </li>
          ))}
        </ol>
      </div>
      {!["CREATED", "EXPIRED"].includes(p.state) && <ClaimForm parcel={p} />}
    </Card>
  );
}

export function OrderPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const api = useApi();
  const q = useQuery({
    queryKey: ["order", id],
    queryFn: () => api.order(id),
    retry: false,
    // Tant que le paiement n'est pas confirmé, on interroge le serveur : c'est lui qui sait, pas la page de retour.
    refetchInterval: (query) => (query.state.data?.paymentStatus === "PENDING" ? 4000 : false),
  });
  useEffect(() => { if (q.data) trackPurchaseOnce(q.data); }, [q.data]); // « purchase » seulement si le serveur a confirmé le paiement
  if (q.isLoading) return <Loading />;
  if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title="Commande introuvable" action={<ButtonLink href="/commandes" variant="secondary">Mes commandes</ButtonLink>}>Elle n'existe pas ou n'appartient pas à ce compte.</EmptyState>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const o = q.data!;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <p className="text-sm"><Link href="/commandes" className="font-semibold text-ocean-700">← Mes commandes</Link></p>
        <h1 className="mt-2 font-display text-step-2 font-bold">Commande {o.id}</h1>
        <p className="text-sm text-ink-soft">Passée le {formatDate(o.createdAt)} · Total <Price amount={o.totalMinor} currency={o.currency} size="sm" /></p>
      </div>
      <PaymentPanel order={o} />
      {o.parcels.map((p) => <ParcelCard key={p.id} p={p} currency={o.currency} />)}
      <Card><h2 className="mb-1 font-display text-step-1 font-bold">Livraison</h2><p className="text-sm text-ink-soft">{o.address.fullName} · {o.address.phone}<br />{o.address.line}, {o.address.city}</p></Card>
    </div>
  );
}
