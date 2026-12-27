import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Loading, LoginForm, SelectField, TextArea, TextField, useApi, useLogout, useMe } from "@nakul/ui";
import { ApiError, type FailureReason, type IncidentKind, type LogisticsDriver, type LogisticsMission } from "@nakul/api-client";
import { DRIVER_STATUS, FAILURE_REASON, FAILURE_REASONS, INCIDENT_KIND, INCIDENT_KINDS, MISSION_STATE, MISSION_TYPE_LABEL } from "./lib/labels.js";
import { Modal, QueryBoundary, ReasonModal, errMsg } from "./lib/ui.js";

/**
 * Application livreur (mobile-first). Le compte connecté est un compte de rôle DRIVER relié à une fiche
 * vérifiée (décision serveur) ; l'application ne fait qu'appeler les transitions autorisées et n'invente aucun état.
 */

function Login() {
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-1 text-2xl font-bold text-brand-700">ÑAKUL DARA</h1>
      <p className="mb-6 text-slate-600">Espace livreur</p>
      <Card><LoginForm allowedRoles={["DRIVER"]} /></Card>
      <p className="mt-4 text-center text-xs text-ink-mute">Utilisez le compte qui vous a été rattaché par le centre logistique.</p>
    </div>
  );
}

function NotLinked({ onLogout }: { onLogout: () => void }) {
  return (
    <Card className="space-y-3 text-center">
      <p className="font-semibold">Ce compte n'est pas relié à un livreur</p>
      <p className="text-sm text-ink-soft">Demandez au centre logistique de vérifier votre compte et de le rattacher à une fiche livreur. Tant que ce n'est pas fait, aucune mission ne peut vous être confiée.</p>
      <Button variant="secondary" onClick={onLogout}>Se déconnecter</Button>
    </Card>
  );
}

function Availability({ driver }: { driver: LogisticsDriver }) {
  const api = useApi();
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["driver"] });
  const m = useMutation({ mutationFn: (s: "AVAILABLE" | "UNAVAILABLE") => api.driver.availability(s), onSuccess: invalidate });
  const st = DRIVER_STATUS[driver.status];
  const canToggle = driver.status === "AVAILABLE" || driver.status === "UNAVAILABLE";
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{driver.name}</p>
          <p className="text-xs text-ink-mute">{driver.phone}{driver.zoneIds.length ? ` · ${driver.zoneIds.join(", ")}` : ""}</p>
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {driver.status === "ON_MISSION" && <p className="text-sm text-ink-mute">Vous êtes en mission. Terminez-la pour changer votre disponibilité.</p>}
      {driver.status === "SUSPENDED" && <Alert tone="danger">Votre compte est suspendu. Contactez le centre logistique.</Alert>}
      {canToggle && (
        <div className="flex gap-2">
          <Button variant={driver.status === "AVAILABLE" ? "secondary" : "primary"} loading={m.isPending && m.variables !== "UNAVAILABLE"} onClick={() => m.mutate("AVAILABLE")}>Disponible</Button>
          <Button variant={driver.status === "UNAVAILABLE" ? "secondary" : "primary"} loading={m.isPending && m.variables !== "AVAILABLE"} onClick={() => m.mutate("UNAVAILABLE")}>Indisponible</Button>
        </div>
      )}
    </Card>
  );
}

function LocationLine({ title, label, city, line, contact, phone }: { title: string; label: string; city: string; line: string; contact: string; phone: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">{title}</p>
      <p className="font-semibold">{label || city} <span className="text-xs font-normal text-ink-mute">· {city}</span></p>
      <p className="text-sm text-ink-soft">{line}</p>
      <p className="text-sm text-ink-soft">{contact} · {phone}</p>
    </div>
  );
}

function PickupPanel({ mission, onDone }: { mission: LogisticsMission; onDone: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["driver", "mission", mission.id], queryFn: () => api.driver.mission(mission.id), retry: false });
  const [collected, setCollected] = useState<string[]>([]);
  const toggle = (id: string) => setCollected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const m = useMutation({
    mutationFn: () => {
      const missing = mission.parcelIds.filter((id) => !collected.includes(id));
      return api.driver.pickup(mission.id, collected, missing);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["driver"] }); void qc.invalidateQueries({ queryKey: ["driver", "mission", mission.id] }); onDone(); },
  });
  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <p className="text-sm font-semibold">Cochez les colis effectivement collectés</p>
      {q.isLoading && <Loading label="Chargement des colis…" />}
      {q.isError && <Alert tone="danger">{errMsg(q.error)}</Alert>}
      {q.data && (
        <ul className="space-y-2">
          {q.data.parcels.map((p) => (
            <li key={p.id}>
              <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm">
                <input type="checkbox" checked={collected.includes(p.id)} onChange={() => toggle(p.id)} className="h-5 w-5" />
                <span><span className="font-medium">{p.reference}</span> <span className="text-ink-mute">· {p.description || "colis"}</span></span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      <p className="text-xs text-ink-mute">Les colis non cochés sont signalés manquants au centre logistique.</p>
      <Button className="w-full" loading={m.isPending} disabled={collected.length === 0} onClick={() => m.mutate()}>Confirmer la collecte ({collected.length}/{mission.parcelIds.length})</Button>
    </div>
  );
}

function MissionCard({ mission }: { mission: LogisticsMission }) {
  const api = useApi();
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["driver"] });
  const [reject, setReject] = useState(false);
  const [complete, setComplete] = useState(false);
  const [fail, setFail] = useState(false);
  const [incident, setIncident] = useState(false);
  const [code, setCode] = useState("");
  const [failReason, setFailReason] = useState<FailureReason>("RECIPIENT_ABSENT");
  const [failNote, setFailNote] = useState("");
  const [kind, setKind] = useState<IncidentKind>("ACCESS");
  const [incNote, setIncNote] = useState("");

  const accept = useMutation({ mutationFn: () => api.driver.accept(mission.id), onSuccess: invalidate });
  const rejectM = useMutation({ mutationFn: (r: string) => api.driver.reject(mission.id, r), onSuccess: () => { setReject(false); invalidate(); } });
  const arrive = useMutation({ mutationFn: () => api.driver.arrive(mission.id), onSuccess: invalidate });
  const depart = useMutation({ mutationFn: () => api.driver.depart(mission.id), onSuccess: invalidate });
  const completeM = useMutation({ mutationFn: () => api.driver.complete(mission.id, code.trim()), onSuccess: () => { setComplete(false); setCode(""); invalidate(); } });
  const failM = useMutation({ mutationFn: () => api.driver.fail(mission.id, failReason, failNote.trim()), onSuccess: () => { setFail(false); setFailNote(""); invalidate(); } });
  const incidentM = useMutation({ mutationFn: () => api.driver.reportIncident(mission.id, kind, incNote.trim()), onSuccess: () => { setIncident(false); setIncNote(""); invalidate(); } });

  const st = MISSION_STATE[mission.state];
  const busy = accept.isPending || arrive.isPending || depart.isPending;
  const err = accept.error ?? arrive.error ?? depart.error;

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{mission.reference} <span className="text-xs text-ink-mute">· {MISSION_TYPE_LABEL[mission.type]}</span></p>
          <p className="text-xs text-ink-mute">{mission.parcelIds.length} colis</p>
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <LocationLine title="Collecte" label={mission.pickup.label} city={mission.pickup.city} line={mission.pickup.line} contact={mission.pickup.contactName} phone={mission.pickup.phone} />
        <LocationLine title="Livraison" label={mission.destination.label} city={mission.destination.city} line={mission.destination.line} contact={mission.destination.contactName} phone={mission.destination.phone} />
      </div>
      {mission.destination.instructions && <Alert tone="info">Consigne : {mission.destination.instructions}</Alert>}
      <p className="text-sm text-ink-mute">{st.hint}</p>
      {err && <Alert tone="danger">{errMsg(err)}</Alert>}

      {mission.state === "ASSIGNED" && (
        <div className="flex gap-2">
          <Button className="flex-1" loading={accept.isPending} onClick={() => accept.mutate()}>Accepter</Button>
          <Button variant="danger" className="flex-1" onClick={() => setReject(true)}>Refuser</Button>
        </div>
      )}
      {mission.state === "ACCEPTED" && <Button className="w-full" loading={arrive.isPending} onClick={() => arrive.mutate()}>Je suis arrivé au point de collecte</Button>}
      {mission.state === "AT_PICKUP" && <PickupPanel mission={mission} onDone={() => undefined} />}
      {mission.state === "COLLECTED" && <Button className="w-full" loading={depart.isPending} onClick={() => depart.mutate()}>Démarrer la livraison</Button>}
      {mission.state === "OUT_FOR_DELIVERY" && (
        <div className="space-y-2">
          <Button className="w-full" onClick={() => setComplete(true)}>Confirmer la livraison</Button>
          <div className="flex gap-2">
            <Button variant="danger" className="flex-1" onClick={() => setFail(true)}>Livraison échouée</Button>
            <Button variant="secondary" className="flex-1" onClick={() => setIncident(true)}>Signaler un incident</Button>
          </div>
        </div>
      )}
      {(mission.state === "COMPLETED" || mission.state === "FAILED" || mission.state === "CANCELLED") && <p className="text-sm text-ink-mute">Mission close{busy ? "" : "."}</p>}

      <ReasonModal open={reject} title="Refuser la mission" intro={mission.reference} label="Motif du refus" confirmLabel="Refuser" busy={rejectM.isPending} error={rejectM.error ? errMsg(rejectM.error) : null} onClose={() => setReject(false)} onConfirm={(r) => rejectM.mutate(r)} />

      <Modal
        open={complete}
        title="Confirmer la livraison"
        onClose={() => { setComplete(false); setCode(""); }}
        footer={<><Button variant="ghost" onClick={() => { setComplete(false); setCode(""); }} disabled={completeM.isPending}>Annuler</Button><Button loading={completeM.isPending} disabled={code.trim().length < 4} onClick={() => completeM.mutate()}>Valider</Button></>}
      >
        <p>Demandez le code de remise au destinataire. La livraison n'est confirmée qu'après validation par le serveur.</p>
        <TextField label="Code de remise" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
        {completeM.error && <p role="alert" className="text-red-700">{errMsg(completeM.error)}</p>}
      </Modal>

      <Modal
        open={fail}
        title="Livraison échouée"
        onClose={() => setFail(false)}
        footer={<><Button variant="ghost" onClick={() => setFail(false)} disabled={failM.isPending}>Annuler</Button><Button variant="danger" loading={failM.isPending} disabled={failNote.trim().length < 3} onClick={() => failM.mutate()}>Signaler l'échec</Button></>}
      >
        <SelectField label="Motif" value={failReason} onChange={(e) => setFailReason(e.target.value as FailureReason)}>
          {FAILURE_REASONS.map((r) => <option key={r} value={r}>{FAILURE_REASON[r]}</option>)}
        </SelectField>
        <TextArea label="Précisions" rows={3} value={failNote} onChange={(e) => setFailNote(e.target.value)} />
        {failM.error && <p role="alert" className="text-red-700">{errMsg(failM.error)}</p>}
      </Modal>

      <Modal
        open={incident}
        title="Signaler un incident"
        onClose={() => setIncident(false)}
        footer={<><Button variant="ghost" onClick={() => setIncident(false)} disabled={incidentM.isPending}>Annuler</Button><Button loading={incidentM.isPending} disabled={incNote.trim().length < 3} onClick={() => incidentM.mutate()}>Envoyer</Button></>}
      >
        <SelectField label="Type d'incident" value={kind} onChange={(e) => setKind(e.target.value as IncidentKind)}>
          {INCIDENT_KINDS.map((k) => <option key={k} value={k}>{INCIDENT_KIND[k]}</option>)}
        </SelectField>
        <TextArea label="Description" rows={3} value={incNote} onChange={(e) => setIncNote(e.target.value)} />
        {incidentM.error && <p role="alert" className="text-red-700">{errMsg(incidentM.error)}</p>}
      </Modal>
    </Card>
  );
}

const FINISHED = ["COMPLETED", "FAILED", "CANCELLED"];

function DriverHome() {
  const api = useApi();
  const qc = useQueryClient();
  const logout = useLogout();
  const me = useQuery({ queryKey: ["driver", "me"], queryFn: () => api.driver.me(), refetchInterval: 30_000, retry: false });
  const notLinked = me.error instanceof ApiError && me.error.status === 403;
  if (notLinked) return <div className="mx-auto max-w-lg px-4 py-10"><NotLinked onLogout={() => { qc.clear(); logout.mutate(); }} /></div>;
  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-6">
      <header className="mb-4 flex items-center justify-between">
        <div><h1 className="text-xl font-bold text-brand-700">Mes courses</h1><p className="text-xs text-ink-mute">ÑAKUL DARA · livreur</p></div>
        <Button variant="ghost" onClick={() => { qc.clear(); logout.mutate(); }}>Déconnexion</Button>
      </header>
      {me.isError && !notLinked ? <ErrorState error={me.error} onRetry={() => void me.refetch()} /> : (
        <QueryBoundary q={me} title="Espace livreur">
          {(d) => (
            <div className="space-y-4">
              <Availability driver={d.driver} />
              {d.missions.length === 0 ? <EmptyState title="Aucune mission">Aucune mission ne vous est affectée pour le moment.</EmptyState> : (
                <div className="space-y-3">
                  {[...d.missions].sort((a, b) => (FINISHED.includes(a.state) ? 1 : 0) - (FINISHED.includes(b.state) ? 1 : 0) || b.createdAt - a.createdAt).map((x) => <MissionCard key={x.id} mission={x} />)}
                </div>
              )}
            </div>
          )}
        </QueryBoundary>
      )}
    </div>
  );
}

export function App() {
  const me = useMe();
  if (me.isLoading) return <Loading />;
  if (me.isError) return <div className="mx-auto max-w-lg px-4 py-10"><ErrorState error={me.error} onRetry={() => void me.refetch()} /></div>;
  if (!me.data || me.data.role !== "DRIVER") return <Login />;
  return <DriverHome />;
}
