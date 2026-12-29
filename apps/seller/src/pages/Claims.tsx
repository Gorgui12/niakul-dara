import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, STATE_LABEL, formatDate, formatMoney, stateTone, useApi } from "@nakul/ui";
import { Page, QueryBoundary, Section, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PRIORITY_LABEL, priorityTone, statusTone } from "../lib/support.js";

export function Claims() {
  const api = useApi();
  const claims = useQuery({ queryKey: ["seller", "claims"], queryFn: () => api.seller.claims(), retry: false });
  const support = useQuery({ queryKey: ["seller", "support"], queryFn: () => api.seller.support.list(), retry: false });
  return (
    <Page title="Réclamations et support">
      <Alert tone="info">
        Les réclamations clients et les dossiers de support concernant vos commandes. ÑAKUL DARA instruit et tranche (remboursement, retour, geste) ;
        vous êtes informé et pouvez répondre à un dossier, ou demander une intervention du support. Vous ne décidez pas du remboursement.
      </Alert>

      <Section title="Dossiers de support" hint="Demandes et réclamations en cours rattachées à vos commandes.">
        <QueryBoundary q={support} title="Dossiers de support">
          {(list) => list.length === 0 ? <EmptyState title="Aucun dossier en cours">Si le support ouvre un dossier sur l'une de vos commandes, il apparaîtra ici.</EmptyState> : (
            <ul className="space-y-3">{list.map((t) => (
              <li key={t.id}><Card className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{t.subject}</p>
                  <div className="flex flex-wrap items-center gap-2"><Badge tone={priorityTone(t.priority)}>Priorité {PRIORITY_LABEL[t.priority]}</Badge><Badge tone={statusTone(t.status)}>{t.statusLabel}</Badge></div>
                </div>
                <p className="text-xs text-ink-mute">{t.categoryLabel}{t.orderId ? <> · commande <Link className="underline" to={`/commandes/${t.orderId}`}>{t.orderId}</Link></> : null} · ouvert le {formatDate(t.createdAt)}</p>
                <Link className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline" to={`/reclamations/${t.id}`}><Deco icon={ICONS.ArrowRight} size={14} />Ouvrir le dossier</Link>
              </Card></li>
            ))}</ul>
          )}
        </QueryBoundary>
      </Section>

      <Section title="Réclamations enregistrées" hint="Signalements ouverts par les clients sur leurs colis.">
        <QueryBoundary q={claims} title="Réclamations">
          {(list) => list.length === 0 ? <EmptyState title="Aucune réclamation">Tant mieux ! Si un client en ouvre une sur l'une de vos commandes, elle apparaîtra ici.</EmptyState> : (
            <ul className="space-y-3">{list.map((c) => (
              <li key={c.id}><Card className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">Réclamation sur le colis <Link className="text-brand-700 underline" to={`/commandes/${c.sellerOrderId}`}>{c.sellerOrderId}</Link></p><Badge tone={stateTone(c.state)}>{STATE_LABEL[c.state]}</Badge></div>
                <p className="text-sm">« {c.reason} »</p>
                <p className="text-xs text-ink-mute">Ouverte le {formatDate(c.createdAt)} · {c.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")} · {formatMoney(c.amountMinor)}</p>
              </Card></li>
            ))}</ul>
          )}
        </QueryBoundary>
      </Section>
    </Page>
  );
}
