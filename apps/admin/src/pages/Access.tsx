import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, SelectField, useApi, useMe } from "@nakul/ui";
import type { StaffMember, StaffRole } from "@nakul/api-client";
import { Page, QueryBoundary, ReasonDialog, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { PERMISSION_LABEL, STAFF_LABEL } from "../lib/labels.js";

type Pending = { member: StaffMember; kind: "role" | "revoke" | "restore"; role?: StaffRole };
export function Access() {
  const api = useApi();
  const qc = useQueryClient();
  const me = useMe();
  const q = useQuery({ queryKey: ["admin", "staff"], queryFn: () => api.admin.staff() });
  const [pending, setPending] = useState<Pending | null>(null);
  const [roles, setRoles] = useState<Record<string, StaffRole>>({});
  const [done, setDone] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: { p: Pending; reason: string }) => api.admin.setStaff(v.p.member.id, v.p.kind === "role" ? { staffRole: v.p.role ?? null, reason: v.reason } : { disabled: v.p.kind === "revoke", reason: v.reason }),
    onSuccess: (_r, v) => { setPending(null); setDone(v.p.kind === "revoke" ? "Accès révoqué : les sessions ouvertes sont coupées." : v.p.kind === "restore" ? "Accès rétabli." : "Rôle modifié."); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  return (
    <Page title="Accès du personnel">
      <QueryBoundary q={q} title="Accès du personnel">{(d) => (
        <>
          <Alert tone="info">Le rôle est vérifié par le serveur à chaque requête. Aucun compte n'a tous les pouvoirs par défaut : un compte sans rôle n'a aucune permission. {d.canManage ? "" : "Vous êtes en consultation seule."}</Alert>
          {done && <Alert tone="success">{done}</Alert>}
          <ul className="space-y-3">
            {d.staff.map((s) => {
              const self = s.id === me.data?.id;
              const chosen = roles[s.id] ?? s.staffRole ?? "AUDITOR";
              return (
                <li key={s.id}><Card className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold">{s.name}{self ? " (vous)" : ""}</p><p className="text-xs text-ink-mute">{s.email}</p></div><div className="flex items-center gap-2">{s.disabled ? <Badge tone="danger">Accès révoqué</Badge> : <Badge tone="success">Actif</Badge>}<Badge>{s.staffRole ? STAFF_LABEL[s.staffRole] : "Sans rôle"}</Badge></div></div>
                  <details className="text-sm"><summary className="cursor-pointer text-ink-soft">{s.permissions.length} permission(s)</summary><ul className="mt-1 list-disc pl-5 text-xs text-ink-soft">{s.permissions.map((p) => <li key={p}>{PERMISSION_LABEL[p] ?? p}</li>)}</ul></details>
                  {d.canManage && !self && (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="w-64"><SelectField label={`Rôle de ${s.name}`} value={chosen} onChange={(e) => setRoles({ ...roles, [s.id]: e.target.value as StaffRole })}>{d.roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}</SelectField></div>
                      <Button variant="secondary" disabled={chosen === s.staffRole} onClick={() => { m.reset(); setDone(null); setPending({ member: s, kind: "role", role: chosen }); }}><Deco icon={ICONS.KeyRound} size={16} />Changer le rôle</Button>
                      {s.disabled ? <Button onClick={() => { m.reset(); setDone(null); setPending({ member: s, kind: "restore" }); }}><Deco icon={ICONS.UserCheck} size={16} />Rétablir l'accès</Button> : <Button variant="danger" onClick={() => { m.reset(); setDone(null); setPending({ member: s, kind: "revoke" }); }}><Deco icon={ICONS.Ban} size={16} />Révoquer l'accès</Button>}
                    </div>
                  )}
                </Card></li>
              );
            })}
          </ul>
          <Section title="Rôles et permissions">
            <ul className="grid gap-3 md:grid-cols-2">{d.roles.map((r) => <li key={r.role}><Card className="h-full p-4"><h3 className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.ShieldCheck} size={16} className="text-brand-600" />{r.label}</h3><ul className="mt-1 list-disc pl-5 text-xs text-ink-soft">{r.permissions.map((p) => <li key={p}>{PERMISSION_LABEL[p] ?? p}</li>)}</ul></Card></li>)}</ul>
          </Section>
          <ReasonDialog open={pending !== null} title={pending ? (pending.kind === "role" ? `Changer le rôle de ${pending.member.name}` : pending.kind === "revoke" ? `Révoquer l'accès de ${pending.member.name}` : `Rétablir l'accès de ${pending.member.name}`) : ""} intro={pending?.kind === "role" && pending.role ? `Nouveau rôle : ${STAFF_LABEL[pending.role]}. Les permissions changent immédiatement.` : pending?.kind === "revoke" ? "Les sessions ouvertes sont coupées et la connexion est refusée." : undefined} confirmLabel="Confirmer" danger={pending?.kind === "revoke"} busy={m.isPending} error={m.error ? errMsg(m.error) : null} onCancel={() => { setPending(null); m.reset(); }} onConfirm={(reason) => pending && m.mutate({ p: pending, reason })} />
        </>
      )}</QueryBoundary>
    </Page>
  );
}
