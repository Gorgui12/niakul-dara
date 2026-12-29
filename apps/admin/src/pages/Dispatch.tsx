import { useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, SelectField, TextField, useApi } from "@nakul/ui";
import type {
  DriverStatus, FailureReason, LogisticsDriver, LogisticsIncident, LogisticsMission,
  LogisticsParcel, LogisticsParcelState, MissionState, MissionType, VehicleType,
} from "@nakul/api-client";
import { ConfirmDialog, Kpi, Page, QueryBoundary, ReasonDialog, errMsg, useUrlState, EmptyState } from "../components/ui.js";
import { Deco, ICONS, iconForText } from "../components/icons.js";
import {
  DRIVER_STATUS, DRIVER_VERIFICATION, FAILURE_REASON, INCIDENT_KIND, L_PARCEL_STATE, MISSION_STATE,
  MISSION_TYPE_LABEL, VEHICLE_TYPE,
} from "../lib/labels.js";
import { dateTime, duration } from "../lib/fmt.js";
import { useCan } from "../lib/perm.js";

/**
 * Centre logistique : vue d'ensemble, livreurs, colis et missions. Chaque action est décidée par le serveur
 * (permission `logistics.manage`) ; l'interface ne fait que masquer ce qui serait refusé.
 */

const TABS: Array<[string, string]> = [["apercu", "Aperçu"], ["livreurs", "Livreurs"], ["colis", "Colis"], ["missions", "Missions"], ["incidents", "Incidents"]];
const MISSION_ORDER: MissionState[] = ["UNASSIGNED", "ASSIGNED", "ACCEPTED", "AT_PICKUP", "COLLECTED", "OUT_FOR_DELIVERY", "FAILED", "COMPLETED", "CANCELLED"];
const PARCEL_ORDER: LogisticsParcelState[] = ["PENDING", "READY_FOR_PICKUP", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED", "RETURNING", "RETURNED", "CANCELLED"];
const DRIVER_ORDER: DriverStatus[] = ["AVAILABLE", "ON_MISSION", "UNAVAILABLE", "SUSPENDED"];
const VEHICLES: VehicleType[] = ["PIETON", "VELO", "MOTO", "VOITURE", "CAMIONNETTE"];
const REASONS: FailureReason[] = ["RECIPIENT_ABSENT", "PHONE_UNREACHABLE", "ADDRESS_NOT_FOUND", "ADDRESS_INCORRECT", "REFUSED", "DAMAGED_PARCEL", "MISSING_PARCEL", "SECURITY_ISSUE", "VEHICLE_BREAKDOWN", "WEATHER", "OTHER"];

interface LocState { label: string; city: string; line: string; contactName: string; phone: string }
const emptyLoc = (): LocState => ({ label: "", city: "", line: "", contactName: "", phone: "" });
const toLocation = (l: LocState) => ({ label: l.label.trim(), city: l.city.trim(), line: l.line.trim(), contactName: l.contactName.trim(), phone: l.phone.trim(), instructions: "", point: null });
const locOk = (l: LocState) => !!l.label.trim() && !!l.city.trim() && !!l.line.trim() && !!l.contactName.trim() && !!l.phone.trim();

function LocationFields({ title, v, set }: { title: string; v: LocState; set: (l: LocState) => void }) {
  const f = (k: keyof LocState) => (e: ChangeEvent<HTMLInputElement>) => set({ ...v, [k]: e.target.value });
  return (
    <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-ink">{title}</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label="Libellé" value={v.label} onChange={f("label")} required />
        <TextField label="Ville" value={v.city} onChange={f("city")} required />
        <TextField label="Adresse" value={v.line} onChange={f("line")} required />
        <TextField label="Contact" value={v.contactName} onChange={f("contactName")} required />
        <TextField label="Téléphone" value={v.phone} onChange={f("phone")} required />
      </div>
    </fieldset>
  );
}

function Overview() {
  const api = useApi();
  const q = useQuery({ queryKey: ["admin", "dispatch", "overview"], queryFn: () => api.admin.dispatch.overview(), refetchInterval: 20_000 });
  return (
    <QueryBoundary q={q} title="Aperçu logistique">{(d) => (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Colis actifs" value={PARCEL_ORDER.filter((s) => !["DELIVERED", "RETURNED", "CANCELLED"].includes(s)).reduce((n, s) => n + (d.parcels[s] ?? 0), 0)} />
          <Kpi label="Missions en cours" value={MISSION_ORDER.filter((s) => !["COMPLETED", "CANCELLED", "FAILED"].includes(s)).reduce((n, s) => n + (d.missions[s] ?? 0), 0)} />
          <Kpi label="Livreurs" value={d.driversTotal} note={`${d.drivers["AVAILABLE"] ?? 0} disponible(s)`} />
          <Kpi label="Incidents ouverts" value={d.incidentsOpen} strong={d.incidentsOpen > 0} />
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <Card><h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Package} size={16} className="text-brand-600" />Colis par état</h2><ul className="space-y-1 text-sm">{PARCEL_ORDER.map((s) => <li key={s} className="flex items-center justify-between"><span>{L_PARCEL_STATE[s].label}</span><span className="tabular font-semibold">{d.parcels[s] ?? 0}</span></li>)}</ul></Card>
          <Card><h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Route} size={16} className="text-brand-600" />Missions par état</h2><ul className="space-y-1 text-sm">{MISSION_ORDER.map((s) => <li key={s} className="flex items-center justify-between"><span>{MISSION_STATE[s].label}</span><span className="tabular font-semibold">{d.missions[s] ?? 0}</span></li>)}</ul></Card>
          <Card><h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Bike} size={16} className="text-brand-600" />Livreurs par état</h2><ul className="space-y-1 text-sm">{DRIVER_ORDER.map((s) => <li key={s} className="flex items-center justify-between"><span>{DRIVER_STATUS[s].label}</span><span className="tabular font-semibold">{d.drivers[s] ?? 0}</span></li>)}</ul><p className="mt-3 text-xs text-ink-mute">Missions en retard : {d.overdueMissions} · {dateTime(d.generatedAt)}</p></Card>
        </div>
      </div>
    )}</QueryBoundary>
  );
}

function RegisterDriverForm() {
  const api = useApi();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [vehicle, setVehicle] = useState<VehicleType>("MOTO");
  const [capacity, setCapacity] = useState("1");
  const [zones, setZones] = useState("");
  const m = useMutation({
    mutationFn: () => api.admin.dispatch.registerDriver({ name: name.trim(), phone: phone.trim(), email: email.trim(), password, vehicle, capacity: Number(capacity) || 1, zoneIds: zones.split(",").map((z) => z.trim()).filter(Boolean) }),
    onSuccess: () => { setName(""); setPhone(""); setEmail(""); setPassword(""); setZones(""); void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] }); },
  });
  const ok = name.trim().length >= 2 && phone.trim().length >= 6 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) && password.length >= 8;
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Bike} size={16} className="text-brand-600" />Enregistrer un livreur</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <TextField label="Nom" value={name} onChange={(e) => setName(e.target.value)} required />
        <TextField label="Téléphone" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <TextField label="E-mail de connexion" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField label="Mot de passe initial" type="password" value={password} onChange={(e) => setPassword(e.target.value)} hint="8 caractères minimum" required />
        <SelectField label="Véhicule" value={vehicle} onChange={(e) => setVehicle(e.target.value as VehicleType)}>{VEHICLES.map((x) => <option key={x} value={x}>{VEHICLE_TYPE[x]}</option>)}</SelectField>
        <TextField label="Capacité" type="number" min={1} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
      </div>
      <TextField label="Zones (séparées par des virgules)" value={zones} onChange={(e) => setZones(e.target.value)} hint="Facultatif. Ex. : Dakar-Plateau, Médina" />
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      <p className="text-xs text-ink-mute">Le compte livreur est créé, vérifié et relié automatiquement. Transmettez l'e-mail et le mot de passe au livreur pour qu'il se connecte à l'application livreur.</p>
      <Button loading={m.isPending} disabled={!ok} onClick={() => m.mutate()}><Deco icon={ICONS.Save} size={16} />Enregistrer</Button>
    </Card>
  );
}

function DriverCard({ d, canManage }: { d: LogisticsDriver; canManage: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [accountEmail, setAccountEmail] = useState("");
  const [suspend, setSuspend] = useState(false);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] });
  const decision = useMutation({ mutationFn: (x: "VERIFIED" | "REJECTED") => api.admin.dispatch.decideDriver(d.id, x), onSuccess: invalidate });
  const link = useMutation({ mutationFn: () => api.admin.dispatch.linkDriverAccount(d.id, { accountEmail: accountEmail.trim() }), onSuccess: () => { setAccountEmail(""); invalidate(); } });
  const unlink = useMutation({ mutationFn: () => api.admin.dispatch.linkDriverAccount(d.id, null), onSuccess: invalidate });
  const avail = useMutation({ mutationFn: (s: "AVAILABLE" | "UNAVAILABLE" | "SUSPENDED") => api.admin.dispatch.setDriverAvailability(d.id, s), onSuccess: () => { setSuspend(false); invalidate(); } });
  const ver = DRIVER_VERIFICATION[d.verification];
  const st = DRIVER_STATUS[d.status];
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{d.name} <span className="text-xs text-ink-mute">· {d.phone}</span></p>
          <p className="text-xs text-ink-mute">{VEHICLE_TYPE[d.vehicle]} · capacité {d.capacity}{d.zoneIds.length ? ` · ${d.zoneIds.join(", ")}` : ""}{d.accountId ? ` · compte ${d.accountId}` : " · aucun compte relié"}</p>
        </div>
        <div className="flex flex-wrap gap-1"><Badge tone={ver.tone}>{ver.label}</Badge><Badge tone={st.tone}>{st.label}</Badge>{!d.active && <Badge tone="danger">Inactif</Badge>}</div>
      </div>
      {canManage && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {decision.error && <Alert tone="danger">{errMsg(decision.error)}</Alert>}
          {link.error && <Alert tone="danger">{errMsg(link.error)}</Alert>}
          {unlink.error && <Alert tone="danger">{errMsg(unlink.error)}</Alert>}
          {avail.error && <Alert tone="danger">{errMsg(avail.error)}</Alert>}
          <div className="flex flex-wrap gap-2">
            {d.verification !== "VERIFIED" && <Button loading={decision.isPending} onClick={() => decision.mutate("VERIFIED")}><Deco icon={ICONS.ShieldCheck} size={16} />Vérifier</Button>}
            {d.verification !== "REJECTED" && <Button variant="danger" loading={decision.isPending} onClick={() => decision.mutate("REJECTED")}><Deco icon={ICONS.XCircle} size={16} />Refuser</Button>}
            {d.status === "SUSPENDED" ? <Button variant="secondary" loading={avail.isPending} onClick={() => avail.mutate("UNAVAILABLE")}><Deco icon={ICONS.CheckCircle2} size={16} />Réactiver</Button> : <Button variant="secondary" onClick={() => setSuspend(true)}><Deco icon={ICONS.Ban} size={16} />Suspendre</Button>}
            {d.accountId && <Button variant="secondary" loading={unlink.isPending} onClick={() => unlink.mutate()}><Deco icon={ICONS.UserMinus} size={16} />Délier le compte</Button>}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[16rem] flex-1"><TextField label="E-mail du compte livreur (relier ou réaffecter)" type="email" value={accountEmail} onChange={(e) => setAccountEmail(e.target.value)} /></div>
            <Button variant="secondary" loading={link.isPending} disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(accountEmail.trim())} onClick={() => link.mutate()}><Deco icon={ICONS.Link2} size={16} />Relier / Réaffecter</Button>
          </div>
        </div>
      )}
      <ConfirmDialog open={suspend} title={`Suspendre ${d.name} ?`} confirmLabel="Suspendre" danger busy={avail.isPending} onCancel={() => setSuspend(false)} onConfirm={() => avail.mutate("SUSPENDED")}>Le livreur ne pourra plus accepter de nouvelles missions. Celles en cours ne sont pas modifiées.</ConfirmDialog>
    </Card>
  );
}

function Drivers() {
  const api = useApi();
  const canManage = useCan()("logistics.manage");
  const q = useQuery({ queryKey: ["admin", "dispatch", "drivers"], queryFn: () => api.admin.dispatch.drivers(), refetchInterval: 30_000 });
  return (
    <QueryBoundary q={q} title="Livreurs">{(list) => (
      <div className="space-y-4">
        {canManage && <RegisterDriverForm />}
        {list.length === 0 ? <EmptyState title="Aucun livreur">Aucun livreur enregistré pour l'instant.</EmptyState> : <ul className="space-y-3">{list.map((d) => <li key={d.id}><DriverCard d={d} canManage={canManage} /></li>)}</ul>}
      </div>
    )}</QueryBoundary>
  );
}

function RegisterParcelForm() {
  const api = useApi();
  const qc = useQueryClient();
  const [orderId, setOrderId] = useState("");
  const [sellerOrderId, setSellerOrderId] = useState("");
  const [store, setStore] = useState("");
  const [storeName, setStoreName] = useState("");
  const [pickup, setPickup] = useState<LocState>(emptyLoc);
  const [dest, setDest] = useState<LocState>(emptyLoc);
  const [desc, setDesc] = useState("");
  const m = useMutation({
    mutationFn: () => api.admin.dispatch.registerParcel({ orderId: orderId.trim(), sellerOrderId: sellerOrderId.trim(), storeId: store.trim(), storeName: storeName.trim(), pickup: toLocation(pickup), destination: toLocation(dest), ...(desc.trim() ? { description: desc.trim() } : {}) }),
    onSuccess: () => { setOrderId(""); setSellerOrderId(""); setStore(""); setStoreName(""); setPickup(emptyLoc()); setDest(emptyLoc()); setDesc(""); void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] }); },
  });
  const ok = !!orderId.trim() && !!sellerOrderId.trim() && !!store.trim() && !!storeName.trim() && locOk(pickup) && locOk(dest);
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Package} size={16} className="text-brand-600" />Enregistrer un colis</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <TextField label="Commande" value={orderId} onChange={(e) => setOrderId(e.target.value)} required />
        <TextField label="Commande vendeur" value={sellerOrderId} onChange={(e) => setSellerOrderId(e.target.value)} required />
        <TextField label="Boutique (id)" value={store} onChange={(e) => setStore(e.target.value)} required />
        <TextField label="Boutique (nom)" value={storeName} onChange={(e) => setStoreName(e.target.value)} required />
      </div>
      <LocationFields title="Point de collecte (boutique)" v={pickup} set={setPickup} />
      <LocationFields title="Destination (acheteur)" v={dest} set={setDest} />
      <TextField label="Description" value={desc} onChange={(e) => setDesc(e.target.value)} hint="Facultatif" />
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      <Button loading={m.isPending} disabled={!ok} onClick={() => m.mutate()}><Deco icon={ICONS.Save} size={16} />Enregistrer le colis</Button>
    </Card>
  );
}

function Parcels() {
  const api = useApi();
  const canManage = useCan()("logistics.manage");
  const u = useUrlState(["etat"] as const);
  const state = u.get("etat");
  const q = useQuery({ queryKey: ["admin", "dispatch", "parcels", state], queryFn: () => api.admin.dispatch.parcels(state ? { state } : {}) , refetchInterval: 30_000 });
  return (
    <QueryBoundary q={q} title="Colis">{(list) => (
      <div className="space-y-4">
        {canManage && <RegisterParcelForm />}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par état">
          <Button variant={!state ? "primary" : "secondary"} aria-pressed={!state} onClick={() => u.set({ etat: "" })}><Deco icon={ICONS.LayoutGrid} size={16} />Tous</Button>
          {PARCEL_ORDER.map((s) => <Button key={s} variant={state === s ? "primary" : "secondary"} aria-pressed={state === s} onClick={() => u.set({ etat: s })}><Deco icon={iconForText(L_PARCEL_STATE[s].label, ICONS.Package)} size={16} />{L_PARCEL_STATE[s].label}</Button>)}
        </div>
        {list.length === 0 ? <EmptyState title="Aucun colis">Aucun colis dans cette vue.</EmptyState> : (
          <ul className="space-y-2">
            {list.map((p: LogisticsParcel) => (
              <li key={p.id}><Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <div>
                  <p className="font-semibold">{p.reference} <span className="text-xs text-ink-mute">· {p.storeName}</span></p>
                  <p className="text-xs text-ink-mute">{p.destination.city} · commande {p.orderId}{p.missionId ? ` · mission ${p.missionId}` : " · sans mission"}</p>
                </div>
                <Badge tone={L_PARCEL_STATE[p.state].tone}>{L_PARCEL_STATE[p.state].label}</Badge>
              </Card></li>
            ))}
          </ul>
        )}
      </div>
    )}</QueryBoundary>
  );
}

function CreateMissionForm({ parcels }: { parcels: LogisticsParcel[] }) {
  const api = useApi();
  const qc = useQueryClient();
  const [type, setType] = useState<MissionType>("DELIVERY");
  const [pick, setPick] = useState("");
  const [pickup, setPickup] = useState<LocState>(emptyLoc);
  const [dest, setDest] = useState<LocState>(emptyLoc);
  const [zone, setZone] = useState("");
  const options = parcels.filter((p) => !p.missionId);
  const m = useMutation({
    mutationFn: () => api.admin.dispatch.createMission({ type, parcelIds: pick ? [pick] : [], pickup: toLocation(pickup), destination: toLocation(dest), ...(zone.trim() ? { zone: zone.trim() } : {}) }),
    onSuccess: () => { setPick(""); setPickup(emptyLoc()); setDest(emptyLoc()); setZone(""); void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] }); },
  });
  const ok = !!pick && locOk(pickup) && locOk(dest);
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Deco icon={ICONS.Route} size={16} className="text-brand-600" />Créer une mission</h2>
      <Alert tone="info">Le code de remise est généré par le serveur et transmis au destinataire. Il n'est jamais stocké en clair.</Alert>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value as MissionType)}><option value="DELIVERY">Livraison</option><option value="RETURN_PICKUP">Reprise retour</option></SelectField>
        <SelectField label="Colis (sans mission)" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">— Choisir —</option>{options.map((p) => <option key={p.id} value={p.id}>{p.reference} · {p.destination.city}</option>)}</SelectField>
        <TextField label="Zone" value={zone} onChange={(e) => setZone(e.target.value)} hint="Facultatif" />
      </div>
      <LocationFields title="Point de collecte" v={pickup} set={setPickup} />
      <LocationFields title="Destination" v={dest} set={setDest} />
      {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
      {m.isSuccess && m.data && <Alert tone="success">Mission {m.data.mission.reference} créée. Code de remise à communiquer au destinataire : <span className="tabular font-bold">{m.data.deliveryCode}</span></Alert>}
      <Button loading={m.isPending} disabled={!ok} onClick={() => m.mutate()}><Deco icon={ICONS.Plus} size={16} />Créer la mission</Button>
    </Card>
  );
}

function MissionCard({ mission, drivers, canManage }: { mission: LogisticsMission; drivers: LogisticsDriver[]; canManage: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [driverId, setDriverId] = useState("");
  const [cancel, setCancel] = useState(false);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] });
  const assign = useMutation({ mutationFn: () => api.admin.dispatch.assignMission(mission.id, driverId), onSuccess: () => { setDriverId(""); invalidate(); } });
  const reassign = useMutation({ mutationFn: () => api.admin.dispatch.reassignMission(mission.id, driverId), onSuccess: () => { setDriverId(""); invalidate(); } });
  const cancelM = useMutation({ mutationFn: (reason: string) => api.admin.dispatch.cancelMission(mission.id, reason), onSuccess: () => { setCancel(false); invalidate(); } });
  const st = MISSION_STATE[mission.state];
  const current = mission.driverId ? drivers.find((d) => d.id === mission.driverId) : null;
  const assignable = drivers.filter((d) => d.active && d.verification === "VERIFIED" && d.status !== "SUSPENDED" && d.id !== mission.driverId);
  const canAssign = mission.state === "UNASSIGNED";
  const canReassign = ["ASSIGNED", "ACCEPTED", "AT_PICKUP"].includes(mission.state);
  const age = duration(Date.now() - mission.createdAt);
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{mission.reference} <span className="text-xs text-ink-mute">· {MISSION_TYPE_LABEL[mission.type]}</span></p>
          <p className="text-xs text-ink-mute">{mission.destination.city} · créée il y a {age} · {mission.parcelIds.length} colis · {current ? `livreur ${current.name}` : "non affectée"}</p>
        </div>
        <div className="flex flex-wrap gap-1"><Badge tone={st.tone}>{st.label}</Badge>{mission.priority > 0 && <Badge tone="warning">Prioritaire</Badge>}</div>
      </div>
      {canManage && (canAssign || canReassign) && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {assign.error && <Alert tone="danger">{errMsg(assign.error)}</Alert>}
          {reassign.error && <Alert tone="danger">{errMsg(reassign.error)}</Alert>}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[16rem] flex-1">
              <SelectField label="Livreur" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                <option value="">— Choisir un livreur —</option>
                {assignable.map((d) => <option key={d.id} value={d.id}>{d.name} · {DRIVER_STATUS[d.status].label}</option>)}
              </SelectField>
            </div>
            {canAssign ? <Button loading={assign.isPending} disabled={!driverId} onClick={() => assign.mutate()}><Deco icon={ICONS.UserCheck} size={16} />Affecter</Button>
              : <Button variant="secondary" loading={reassign.isPending} disabled={!driverId} onClick={() => reassign.mutate()}><Deco icon={ICONS.Route} size={16} />Réaffecter</Button>}
            <Button variant="danger" onClick={() => setCancel(true)}><Deco icon={ICONS.X} size={16} />Annuler</Button>
          </div>
        </div>
      )}
      <ReasonDialog open={cancel} title={`Annuler la mission ${mission.reference} ?`} label="Motif d'annulation" confirmLabel="Confirmer l'annulation" danger busy={cancelM.isPending} error={cancelM.error ? errMsg(cancelM.error) : null} onCancel={() => setCancel(false)} onConfirm={(reason) => cancelM.mutate(reason)} />
    </Card>
  );
}

function Missions() {
  const api = useApi();
  const canManage = useCan()("logistics.manage");
  const q = useQuery({ queryKey: ["admin", "dispatch", "missions"], queryFn: () => api.admin.dispatch.missions(), refetchInterval: 20_000 });
  const qp = useQuery({ queryKey: ["admin", "dispatch", "parcels", "alloc"], queryFn: () => api.admin.dispatch.parcels(), refetchInterval: 60_000 });
  const qd = useQuery({ queryKey: ["admin", "dispatch", "drivers", "assignable"], queryFn: () => api.admin.dispatch.drivers(), refetchInterval: 60_000 });
  return (
    <QueryBoundary q={q} title="Missions">{(list) => (
      <div className="space-y-4">
        {canManage && <CreateMissionForm parcels={qp.data ?? []} />}
        {list.length === 0 ? <EmptyState title="Aucune mission">Aucune mission créée pour l'instant.</EmptyState> : <ul className="space-y-3">{list.map((x) => <li key={x.id}><MissionCard mission={x} drivers={qd.data ?? []} canManage={canManage} /></li>)}</ul>}
      </div>
    )}</QueryBoundary>
  );
}

function IncidentCard({ i, canManage }: { i: LogisticsIncident; canManage: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [resolve, setResolve] = useState(false);
  const [kind, setKind] = useState<FailureReason>("RECIPIENT_ABSENT");
  const m = useMutation({ mutationFn: (note: string) => api.admin.dispatch.resolveIncident(i.id, note), onSuccess: () => { setResolve(false); void qc.invalidateQueries({ queryKey: ["admin", "dispatch"] }); } });
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{INCIDENT_KIND[i.kind]} <span className="text-xs text-ink-mute">· mission {i.missionId}</span></p>
          <p className="text-xs text-ink-mute">{i.reason ? `${FAILURE_REASON[i.reason]} · ` : ""}{dateTime(i.at)} · déclaré par {i.reportedBy}</p>
        </div>
        <Badge tone={i.status === "OPEN" ? "warning" : "success"}>{i.status === "OPEN" ? "Ouvert" : "Résolu"}</Badge>
      </div>
      {i.note && <p className="text-sm text-ink-soft">{i.note}</p>}
      {i.status === "RESOLVED" && i.resolution && <Alert tone="success">Résolu par {i.resolution.by} le {dateTime(i.resolution.at)} : {i.resolution.note}</Alert>}
      {canManage && i.status === "OPEN" && (
        <>
          {m.error && <Alert tone="danger">{errMsg(m.error)}</Alert>}
          <div className="flex items-center gap-2">
            <SelectField label="Motif (traçabilité)" value={kind} onChange={(e) => setKind(e.target.value as FailureReason)}>{REASONS.map((r) => <option key={r} value={r}>{FAILURE_REASON[r]}</option>)}</SelectField>
            <Button onClick={() => setResolve(true)}><Deco icon={ICONS.CheckCircle2} size={16} />Résoudre</Button>
          </div>
          <ReasonDialog open={resolve} title="Résoudre l'incident" intro={FAILURE_REASON[kind]} label="Note de résolution" confirmLabel="Marquer résolu" busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => setResolve(false)} onConfirm={(note) => m.mutate(note)} />
        </>
      )}
    </Card>
  );
}

function Incidents() {
  const api = useApi();
  const canManage = useCan()("logistics.manage");
  const q = useQuery({ queryKey: ["admin", "dispatch", "incidents"], queryFn: () => api.admin.dispatch.incidents(), refetchInterval: 20_000 });
  return (
    <QueryBoundary q={q} title="Incidents">{(list) => list.length === 0 ? <EmptyState title="Aucun incident" /> : <ul className="space-y-3">{list.map((i) => <li key={i.id}><IncidentCard i={i} canManage={canManage} /></li>)}</ul>}</QueryBoundary>
  );
}

export function Dispatch() {
  const u = useUrlState(["onglet"] as const);
  const tab = u.get("onglet") || "apercu";
  return (
    <Page title="Centre logistique">
      <Alert tone="info">Coordination des colis et des livreurs du dernier kilomètre. Les décisions (affectation, vérification, résolution) sont prises côté serveur et journalisées ; l'interface ne fait que les déclencher.</Alert>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Sections">{TABS.map(([k, label]) => <Button key={k} variant={tab === k ? "primary" : "secondary"} aria-pressed={tab === k} onClick={() => u.set({ onglet: k })}><Deco icon={k === "livreurs" ? ICONS.Bike : k === "colis" ? ICONS.Package : k === "missions" ? ICONS.Route : k === "incidents" ? ICONS.AlertTriangle : ICONS.LayoutDashboard} size={16} />{label}</Button>)}</div>
      {tab === "apercu" && <Overview />}
      {tab === "livreurs" && <Drivers />}
      {tab === "colis" && <Parcels />}
      {tab === "missions" && <Missions />}
      {tab === "incidents" && <Incidents />}
    </Page>
  );
}
