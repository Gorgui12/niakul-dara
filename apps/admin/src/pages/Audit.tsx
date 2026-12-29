import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Card, TextField, useApi } from "@nakul/ui";
import { Page, Pager, QueryBoundary, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { dateTime } from "../lib/fmt.js";
import { auditLabel } from "../lib/labels.js";

const LIMIT = 30;
function Detail({ d }: { d: unknown }) {
  if (d === null || d === undefined || d === "") return null;
  if (typeof d === "string") return <p className="mt-1 text-xs text-ink-soft">{d}</p>;
  const o = d as { role?: string | null; reason?: string; before?: unknown; after?: unknown };
  return (
    <div className="mt-1 space-y-0.5 text-xs text-ink-soft">
      {o.reason && <p>Motif : {o.reason}</p>}
      {o.before !== undefined && <p>Avant : <code>{JSON.stringify(o.before)}</code></p>}
      {o.after !== undefined && <p>Après : <code>{JSON.stringify(o.after)}</code></p>}
      {o.role && <p>Rôle de l'acteur : {o.role}</p>}
    </div>
  );
}
export function Audit() {
  const api = useApi();
  const u = useUrlState(["acteur", "action", "ressource", "offset"] as const);
  const offset = Number(u.get("offset")) || 0;
  const q = useQuery({ queryKey: ["admin", "audit", u.get("acteur"), u.get("action"), u.get("ressource"), offset], queryFn: () => api.admin.audit({ actor: u.get("acteur"), action: u.get("action"), subject: u.get("ressource"), limit: LIMIT, offset }), refetchInterval: 30_000 });
  return (
    <Page title="Journal d'audit">
      <Card className="p-4">
        <form className="grid gap-3 md:grid-cols-3" role="search" aria-label="Filtrer le journal" onSubmit={(e) => e.preventDefault()}>
          <TextField label="Action (code exact, ex. STORE_SUSPEND)" defaultValue={u.get("action")} onChange={(e) => u.set({ action: e.target.value.trim() })} />
          <TextField label="Ressource (ex. store:sto_…)" defaultValue={u.get("ressource")} onChange={(e) => u.set({ ressource: e.target.value.trim() })} />
          <TextField label="Identifiant de l'acteur" defaultValue={u.get("acteur")} onChange={(e) => u.set({ acteur: e.target.value.trim() })} />
        </form>
      </Card>
      <QueryBoundary q={q} title="Journal d'audit">{(d) => (
        <>
          {d.intact ? <Alert tone="success">Chaîne d'intégrité vérifiée à {dateTime(d.generatedAt)} : aucune entrée modifiée ou supprimée.</Alert> : <Alert tone="danger">Intégrité compromise : la chaîne de hachage est rompue. Signalez-le immédiatement.</Alert>}
          <p className="text-xs text-ink-mute">Journal en ajout seul, chaîné par hachage. Aucun secret ni mot de passe n'y figure. L'adresse IP et l'identifiant de requête ne sont pas journalisés.</p>
          {d.items.length === 0 ? <EmptyState title="Aucune entrée" /> : (
            <>
              <ol className="space-y-2">
                {d.items.map((e) => (
                  <li key={e.seq}><Card className="p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.ScrollText} size={15} className="text-brand-600" />{auditLabel(e.action)} <span className="font-normal text-ink-mute">· {e.subject}</span></p><span className="flex items-center gap-2 text-xs text-ink-mute"><Badge>#{e.seq}</Badge>{dateTime(e.at)}</span></div>
                    <p className="text-xs text-ink-mute">Par {e.actorName ?? e.actor}</p>
                    <Detail d={e.detail} />
                  </Card></li>
                ))}
              </ol>
              <Pager total={d.total} limit={d.limit} offset={d.offset} onOffset={(n) => u.set({ offset: n ? String(n) : "" })} />
            </>
          )}
        </>
      )}</QueryBoundary>
    </Page>
  );
}
