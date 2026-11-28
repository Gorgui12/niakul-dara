"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDate, useApi } from "@nakul/ui";
import { Badge, ButtonLink, EmptyState, ErrorState, Loading } from "@/ui";
import { PRIORITY_LABEL, TICKET_TYPE_LABEL, priorityTone, statusTone } from "@/lib/support";

export function SupportHome() {
  const api = useApi();
  const q = useQuery({ queryKey: ["support", "tickets"], queryFn: () => api.support.tickets(), retry: false });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-step-2 font-bold">Mes dossiers de support</h1>
          <p className="text-sm text-ink-soft">Suivez ici vos demandes, réclamations et litiges, et nos réponses.</p>
        </div>
        <ButtonLink href="/support/nouveau">Ouvrir un dossier</ButtonLink>
      </div>

      <p className="mb-6 text-sm text-ink-soft">
        Une question ? Le <Link href="/aide" className="font-semibold text-ocean-700 underline">centre d'aide</Link> répond peut-être immédiatement.
      </p>

      {q.data!.length === 0 ? (
        <EmptyState title="Aucun dossier pour le moment" action={<ButtonLink href="/aide" variant="secondary">Consulter le centre d'aide</ButtonLink>}>
          Quand vous signalez un problème depuis une commande ou depuis « Ouvrir un dossier », il apparaît ici avec son suivi.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {q.data!.map((t) => (
            <li key={t.id}>
              <Link href={`/support/${t.id}`} className="block rounded-panel border border-line bg-white p-4 no-underline hover:border-ocean-400">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display font-semibold text-ink">{t.subject}</span>
                  <Badge tone={statusTone(t.status)}>{t.statusLabel}</Badge>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
                  <span>{TICKET_TYPE_LABEL[t.type]} · {t.categoryLabel}</span>
                  <span>Ouvert le {formatDate(t.createdAt)}</span>
                  {t.orderId && <span>Commande {t.orderId}</span>}
                  <Badge tone={priorityTone(t.priority)}>{PRIORITY_LABEL[t.priority]}</Badge>
                  {t.resolutionBreached && <span className="font-semibold text-bad">Délai cible dépassé</span>}
                </div>
                {t.lastPublicMessageAt && <p className="mt-1 text-xs text-ink-mute">Dernier message le {formatDate(t.lastPublicMessageAt)}</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
