import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, STATE_LABEL, formatMoney, stateTone, useApi } from "@nakul/ui";
import { Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { useCan } from "../lib/perm.js";

const LIMIT = 20;
export function Claims() {
  const api = useApi();
  const can = useCan();
  const u = useUrlState(["offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "claims", offset], queryFn: () => api.admin.claims({ limit: LIMIT, offset }), refetchInterval: 30_000 });
  return (
    <Page title="Litiges et réclamations">
      <Alert tone="info">Réclamations ouvertes par les clients. Chacune ouvre un cas dans {can("cases.handle") ? <Link className="underline" to="/cas">« Cas à traiter »</Link> : "« Cas à traiter »"} (prise en charge, résolution motivée, double validation au-delà du seuil). Le circuit complet de litige (preuves, appel, remboursement) n'est pas encore branché : voir <Link className="underline" to="/bientot">fonctions à venir</Link>.</Alert>
      <QueryBoundary q={q} title="Litiges et réclamations">{(d) => d.items.length === 0 ? <EmptyState title="Aucune réclamation" /> : (
        <>
          <ul className="space-y-3">
            {d.items.map((c) => (
              <li key={c.id}><Card className="space-y-1 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="flex flex-wrap items-center gap-1.5 font-semibold"><Deco icon={ICONS.Flag} size={15} className="text-brand-600" />{c.id} · {c.orderId ? <Link className="underline" to={`/commandes/${c.orderId}`}>{c.orderId}</Link> : "commande inconnue"}</p>{c.parcelState && <Badge tone={stateTone(c.parcelState)}>{STATE_LABEL[c.parcelState]}</Badge>}</div>
                <p>{c.reason}</p>
                <p className="text-xs text-ink-mute">Ouverte le {dateTime(c.createdAt)} · {c.store ? c.store.name : "boutique inconnue"} · colis {c.parcelId}{c.amountMinor !== null ? ` · enjeu ${formatMoney(c.amountMinor, c.currency)}` : ""}{c.buyer ? ` · client ${c.buyer}` : ""}</p>
              </Card></li>
            ))}
          </ul>
          <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
        </>
      )}</QueryBoundary>
    </Page>
  );
}
