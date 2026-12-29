import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, TextField, useApi } from "@nakul/ui";
import type { AdminCategory } from "@nakul/api-client";
import { Page, QueryBoundary, ReasonDialog, Section, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

type Pending = { cat: AdminCategory; kind: "toggle" | "edit"; name?: string; order?: number };

/** Taxonomie du catalogue : les catégories, leur ordre et leur état viennent du serveur ; aucune n'est codée dans l'interface. */
export function Categories() {
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "categories"], queryFn: () => api.admin.categories() });
  const [pending, setPending] = useState<Pending | null>(null);
  const [edits, setEdits] = useState<Record<string, { name: string; order: string }>>({});
  const [done, setDone] = useState<string | null>(null);
  const [nw, setNw] = useState({ name: "", parentId: "" });
  const m = useMutation({
    mutationFn: (v: { p: Pending; reason: string }) => api.admin.updateCategory(v.p.cat.id, v.p.kind === "toggle" ? { active: !v.p.cat.active, reason: v.reason } : { ...(v.p.name !== undefined ? { name: v.p.name } : {}), ...(v.p.order !== undefined ? { order: v.p.order } : {}), reason: v.reason }),
    onSuccess: (_r, v) => { setPending(null); setDone(v.p.kind === "toggle" ? (v.p.cat.active ? "Catégorie désactivée : aucun produit n'a été supprimé." : "Catégorie réactivée.") : "Catégorie modifiée."); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  const create = useMutation({
    mutationFn: () => api.admin.createCategory({ name: nw.name.trim(), parentId: nw.parentId || null }),
    onSuccess: () => { setNw({ name: "", parentId: "" }); setDone("Catégorie créée."); void qc.invalidateQueries({ queryKey: ["admin"] }); },
  });
  return (
    <Page title="Catégories du catalogue">
      <QueryBoundary q={q} title="Catégories du catalogue">{(d) => {
        const byParent = (id: string | null) => d.items.filter((c) => c.parentId === id);
        const row = (c: AdminCategory, depth: number): JSX.Element => {
          const e = edits[c.id] ?? { name: c.name, order: String(c.order) };
          const changed = e.name.trim() !== c.name || Number(e.order) !== c.order;
          return (
            <li key={c.id}>
              <div style={{ marginLeft: depth * 16 }}><Card className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 font-semibold"><Deco icon={depth === 0 ? ICONS.FolderTree : ICONS.Tag} size={16} className="text-brand-600" />{c.name} <span className="text-xs font-normal text-ink-mute">({c.id})</span></p>
                  <div className="flex items-center gap-2"><Badge tone={c.active ? "success" : "neutral"}>{c.active ? "Active" : "Désactivée"}</Badge><span className="text-xs text-ink-mute">{c.productCount} produit{c.productCount > 1 ? "s" : ""} · {c.attributeCount} attribut{c.attributeCount > 1 ? "s" : ""} propre{c.attributeCount > 1 ? "s" : ""}</span></div>
                </div>
                {d.canManage && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-56"><TextField label={`Nom de ${c.name}`} value={e.name} onChange={(ev) => setEdits({ ...edits, [c.id]: { ...e, name: ev.target.value } })} /></div>
                    <div className="w-24"><TextField label={`Ordre de ${c.name}`} inputMode="numeric" value={e.order} onChange={(ev) => setEdits({ ...edits, [c.id]: { ...e, order: ev.target.value } })} /></div>
                    <Button variant="secondary" disabled={!changed} onClick={() => { m.reset(); setDone(null); setPending({ cat: c, kind: "edit", name: e.name.trim(), order: Number(e.order) }); }}><Deco icon={ICONS.Save} size={16} />Enregistrer</Button>
                    <Button variant={c.active ? "danger" : "primary"} onClick={() => { m.reset(); setDone(null); setPending({ cat: c, kind: "toggle" }); }}><Deco icon={c.active ? ICONS.Ban : ICONS.CheckCircle2} size={16} />{c.active ? "Désactiver" : "Réactiver"}</Button>
                  </div>
                )}
              </Card></div>
              {byParent(c.id).length > 0 && <ul className="mt-2 space-y-2">{byParent(c.id).map((k) => row(k, depth + 1))}</ul>}
            </li>
          );
        };
        return (
          <>
            <Alert tone="info">Les catégories pilotent la navigation, le formulaire vendeur, les fiches produit et les filtres de la boutique. Désactiver une catégorie la retire de la navigation et des nouveaux produits, sans supprimer ni déplacer aucun produit. Les attributs d'une catégorie se définissent dans la taxonomie du serveur. {d.canManage ? "" : "Vous êtes en consultation seule."}</Alert>
            {done && <Alert tone="success">{done}</Alert>}
            <Section title="Arborescence">
              <ul className="space-y-2">{byParent(null).map((c) => row(c, 0))}</ul>
            </Section>
            {d.canManage && (
              <Section title="Ajouter une catégorie" hint="La nouvelle catégorie hérite des attributs de sa catégorie parente.">
                <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); create.mutate(); }}>
                  <div className="w-64"><TextField label="Nom de la nouvelle catégorie" value={nw.name} onChange={(ev) => setNw({ ...nw, name: ev.target.value })} /></div>
                  <div className="w-64"><label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="parent-new">Catégorie parente</label>
                    <select id="parent-new" className="w-full rounded-lg border border-slate-300 p-2 text-sm" value={nw.parentId} onChange={(ev) => setNw({ ...nw, parentId: ev.target.value })}><option value="">Aucune (catégorie principale)</option>{d.items.filter((c) => c.parentId === null || d.items.find((p) => p.id === c.parentId)?.parentId === null).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                  <Button type="submit" loading={create.isPending} disabled={nw.name.trim().length < 2}><Deco icon={ICONS.Plus} size={16} />Créer</Button>
                </form>
                {create.error && <Alert tone="danger">{errMsg(create.error)}</Alert>}
              </Section>
            )}
            <ReasonDialog open={pending !== null} title={pending ? (pending.kind === "toggle" ? `${pending.cat.active ? "Désactiver" : "Réactiver"} « ${pending.cat.name} »` : `Modifier « ${pending.cat.name} »`) : ""} confirmLabel="Confirmer" danger={pending?.kind === "toggle" && pending.cat.active === true} busy={m.isPending} error={m.error ? errMsg(m.error) : null} minLength={pending?.kind === "toggle" && pending.cat.active ? 3 : 0}
              onConfirm={(reason) => { if (pending) m.mutate({ p: pending, reason }); }} onCancel={() => setPending(null)} />
          </>
        );
      }}</QueryBoundary>
    </Page>
  );
}
