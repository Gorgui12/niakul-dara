"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ApiError, type SupportAttachmentInput, type SupportCategoryInfo } from "@nakul/api-client";
import { useApi } from "@nakul/ui";
import { Alert, Button, Card, ErrorState, Loading, SelectField, TextArea, TextField } from "@/ui";

const MAX_ATTACHMENTS = 6;
const MAX_ATTACHMENT_BYTES = 300_000;
const MAX_DESCRIPTION = 4000;
const MAX_SUBJECT = 160;

const toBase64 = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

export function NewTicket() {
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();
  const preOrder = params.get("orderId") ?? "";
  const preParcel = params.get("parcelId") ?? "";

  const cats = useQuery({ queryKey: ["support", "categories"], queryFn: () => api.support.categories(), retry: false });
  const orders = useQuery({ queryKey: ["orders"], queryFn: () => api.orders(), retry: false });

  const [cat, setCat] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [orderId, setOrderId] = useState(preOrder);
  const [parcelId, setParcelId] = useState(preParcel);
  const [attachments, setAttachments] = useState<SupportAttachmentInput[]>([]);
  const [fileError, setFileError] = useState("");
  const idempotencyKey = useMemo(() => `sup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`, []);

  const selected: SupportCategoryInfo | undefined = cats.data?.categories.find((c) => c.id === cat);
  const myOrders = orders.data ?? [];
  const parcels = myOrders.find((o) => o.id === orderId)?.parcels ?? [];

  const m = useMutation({
    mutationFn: () => api.support.create({
      categoryId: cat, subject: subject.trim(), description: description.trim(),
      orderId: orderId || null, parcelId: parcelId || null,
      ...(attachments.length ? { attachments } : {}), idempotencyKey,
    }),
    onSuccess: (r) => router.push(`/support/${r.ticket.id}`),
  });

  const canSubmit = cat !== "" && subject.trim().length >= 3 && description.trim().length >= 10 && (!selected?.requiresOrder || orderId !== "");

  async function addFiles(list: FileList | null) {
    if (!list) return;
    setFileError("");
    const next = [...attachments];
    for (const f of Array.from(list)) {
      if (next.length >= MAX_ATTACHMENTS) { setFileError(`Maximum ${MAX_ATTACHMENTS} pièces jointes.`); break; }
      if (f.size > MAX_ATTACHMENT_BYTES) { setFileError(`« ${f.name} » dépasse 300 Ko.`); continue; }
      const bytes = new Uint8Array(await f.arrayBuffer());
      next.push({ filename: f.name, mime: f.type || "application/octet-stream", dataBase64: toBase64(bytes) });
    }
    setAttachments(next);
  }

  if (cats.isLoading) return <Loading />;
  if (cats.isError) return <ErrorState error={cats.error} onRetry={() => void cats.refetch()} />;

  const groups = new Map<string, SupportCategoryInfo[]>();
  for (const c of cats.data!.categories) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);

  return (
    <div className="mx-auto max-w-2xl">
      <p className="text-sm"><Link href="/support" className="font-semibold text-ocean-700">← Mes dossiers</Link></p>
      <h1 className="mb-1 mt-2 font-display text-step-2 font-bold">Ouvrir un dossier</h1>
      <p className="mb-6 text-sm text-ink-soft">Décrivez votre situation. Un dossier conserve l'historique de nos échanges ; vous serez informé ici de chaque réponse.</p>

      {m.error && <div className="mb-4"><Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Envoi impossible. Réessayez."}</Alert></div>}

      <Card className="space-y-4">
        <SelectField label="Motif" value={cat} onChange={(e) => setCat(e.target.value)} required>
          <option value="">Choisissez un motif…</option>
          {cats.data && [...groups.entries()].map(([group, list]) => (
            <optgroup key={group} label={cats.data.groups[group as keyof typeof cats.data.groups]}>
              {list.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </optgroup>
          ))}
        </SelectField>

        {selected && <p className="text-sm text-ink-soft">{selected.hint}</p>}
        {selected?.sensitive && <Alert tone="warning">Ce motif concerne la sécurité ou des données sensibles : seuls les agents habilités y auront accès.</Alert>}

        <TextField label="Objet" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={MAX_SUBJECT} required hint="Un résumé court de votre demande." />
        <TextArea label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={MAX_DESCRIPTION} rows={6} required hint={`${description.length}/${MAX_DESCRIPTION} caractères. Décrivez les faits : ce qui devait se passer, ce qui s'est passé.`} />

        <SelectField label={selected?.requiresOrder ? "Commande concernée (obligatoire)" : "Commande concernée (facultatif)"} value={orderId} onChange={(e) => { setOrderId(e.target.value); setParcelId(""); }}>
          <option value="">Aucune / je ne sais pas</option>
          {myOrders.map((o) => <option key={o.id} value={o.id}>{o.id} · {new Date(o.createdAt).toLocaleDateString("fr-FR")}</option>)}
        </SelectField>

        {parcels.length > 1 && (
          <SelectField label="Colis concerné (facultatif)" value={parcelId} onChange={(e) => setParcelId(e.target.value)}>
            <option value="">Tous les colis de la commande</option>
            {parcels.map((p) => <option key={p.id} value={p.id}>{p.store} · {p.id}</option>)}
          </SelectField>
        )}

        <div>
          <label htmlFor="pj" className="mb-1 block text-sm font-medium text-ink">Pièces jointes (facultatif)</label>
          <input id="pj" type="file" multiple accept="image/*,application/pdf" onChange={(e) => void addFiles(e.target.files)} className="block w-full text-sm text-ink-soft" />
          <p className="mt-1 text-xs text-ink-mute">Photos ou PDF, {MAX_ATTACHMENTS} au maximum, 300 Ko par fichier. Jamais exigées pour ouvrir un dossier.</p>
          {fileError && <p role="alert" className="mt-1 text-sm text-bad">{fileError}</p>}
          {attachments.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {attachments.map((a, i) => (
                <li key={i} className="flex items-center justify-between gap-2 rounded-ctl bg-mist px-3 py-1.5">
                  <span className="truncate">{a.filename}</span>
                  <button type="button" className="text-ink-mute hover:text-bad" onClick={() => setAttachments(attachments.filter((_, j) => j !== i))} aria-label={`Retirer ${a.filename}`}>Retirer</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {selected && selected.evidence.length > 0 && (
          <div className="rounded-ctl bg-mist p-3 text-sm text-ink-soft">
            <p className="font-semibold text-ink">Éléments souvent utiles (indicatif)</p>
            <ul className="mt-1 list-disc pl-5">{selected.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button loading={m.isPending} disabled={!canSubmit} onClick={() => m.mutate()}>Ouvrir le dossier</Button>
          <Link href="/support" className="rounded-ctl px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-mist-deep">Annuler</Link>
        </div>
      </Card>
    </div>
  );
}
