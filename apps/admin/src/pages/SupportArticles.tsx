import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HelpGroup } from "@nakul/api-client";
import { Alert, Badge, Button, Card, formatDate, SelectField, TextArea, TextField, useApi } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary, errMsg } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

const GROUPS: Array<[HelpGroup, string]> = [["ORDER", "Commandes"], ["PAYMENT", "Paiements"], ["DELIVERY", "Livraison"], ["SELLER", "Vendeurs"], ["ACCOUNT", "Compte"], ["PLATFORM", "Plateforme"]];

const empty = { slug: "", title: "", group: "ORDER" as HelpGroup, summary: "", body: "" };

export function SupportArticles() {
  const api = useApi();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [group, setGroup] = useState<HelpGroup | "">("");
  const [form, setForm] = useState(empty);
  const [creating, setCreating] = useState(false);
  const q = useQuery({ queryKey: ["admin", "support", "articles", group], queryFn: () => api.admin.support.articles({ ...(group ? { group } : {}) }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "support", "articles"] });

  const create = useMutation({
    mutationFn: () => api.admin.support.createArticle({ slug: form.slug.trim(), title: form.title.trim(), group: form.group, summary: form.summary.trim(), body: form.body.trim() }),
    onSuccess: () => { setForm(empty); setCreating(false); void refresh(); },
  });
  const publish = useMutation({ mutationFn: ({ id, published }: { id: string; published: boolean }) => api.admin.support.setArticlePublished(id, published), onSuccess: () => void refresh() });

  const valid = form.slug.trim().length >= 2 && form.title.trim().length >= 3 && form.summary.trim().length >= 5 && form.body.trim().length >= 20;

  return (
    <Page title="Contenu du centre d'aide" actions={<Button variant="ghost" onClick={() => nav("/support")}>← File de support</Button>}>
      <Alert tone="info">Articles publiés dans le centre d'aide public. Les articles livrés d'origine sont marqués « socle » ; vous pouvez les compléter par vos propres articles.</Alert>

      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Motif" value={group} onChange={(e) => setGroup(e.target.value as HelpGroup | "")} className="max-w-xs">
          <option value="">Tous</option>
          {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
        {!creating && <Button onClick={() => setCreating(true)}><Deco icon={ICONS.Plus} size={16} />Nouvel article</Button>}
      </div>

      {creating && (
        <Card className="space-y-3">
          <h3 className="flex items-center gap-2 font-semibold"><Deco icon={ICONS.FileText} size={17} className="text-brand-600" />Créer un article</h3>
          <TextField label="Identifiant (slug)" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} hint="Segment d'URL, ex. « suivre-mon-remboursement »." required />
          <TextField label="Titre" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          <SelectField label="Motif" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value as HelpGroup })}>
            {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectField>
          <TextField label="Résumé" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} required />
          <TextArea label="Corps de l'article" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={8} required hint="Texte simple : paragraphes séparés par une ligne vide, titres « ## », gras « **…** »." />
          {create.error && <Alert tone="danger">{errMsg(create.error)}</Alert>}
          <div className="flex gap-2">
            <Button loading={create.isPending} disabled={!valid} onClick={() => create.mutate()}><Deco icon={ICONS.Save} size={16} />Créer (brouillon)</Button>
            <Button variant="ghost" onClick={() => { setCreating(false); setForm(empty); }}><Deco icon={ICONS.X} size={16} />Annuler</Button>
          </div>
        </Card>
      )}

      <QueryBoundary q={q} title="Articles">
        {(list) => list.length === 0 ? <Card><p className="text-sm text-ink-soft">Aucun article pour ce filtre.</p></Card> : (
          <ul className="space-y-3">
            {list.map((a) => (
              <li key={a.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{a.title}</span>
                      <Badge tone={a.published ? "success" : "neutral"}>{a.published ? "Publié" : "Brouillon"}</Badge>
                      <Badge tone="info">{a.source === "BASE" ? "Socle" : "Personnalisé"}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-ink-mute">/{a.slug} · {GROUPS.find(([v]) => v === a.group)?.[1] ?? a.group} · modifié le {formatDate(a.updatedAt)}</p>
                    <p className="mt-1 text-sm text-ink-soft">{a.summary}</p>
                  </div>
                  <Button variant={a.published ? "ghost" : "secondary"} loading={publish.isPending} onClick={() => publish.mutate({ id: a.id, published: !a.published })}><Deco icon={a.published ? ICONS.EyeOff : ICONS.Eye} size={16} />{a.published ? "Dépublier" : "Publier"}</Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>

      {(create.isSuccess || publish.isSuccess) && <Confirmed onClose={() => { create.reset(); publish.reset(); }}>Base d'aide mise à jour.</Confirmed>}
    </Page>
  );
}
