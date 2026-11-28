import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError, type AttributeDef, type AttributeValue, type OwnProduct, type StockMove } from "@nakul/api-client";
import { Alert, Button, Card, SelectField, TextArea, TextField, formatDate, formatMoney, useApi } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary, Section } from "../components/ui.js";

const dim = z.preprocess((v) => (v === "" || v === undefined || v === null ? undefined : Number(v)), z.number({ invalid_type_error: "Nombre requis" }).int("Entier requis").positive("> 0").max(99999).optional());
const schema = z.object({
  title: z.string().trim().min(1, "Titre requis").max(120, "120 caractères maximum"),
  category: z.string().trim().min(1, "Choisissez une catégorie").max(80),
  brand: z.string().trim().max(60, "60 caractères maximum"),
  description: z.string().max(4000, "4000 caractères maximum"),
  sku: z.string().trim().max(40, "40 caractères maximum"),
  priceMinor: z.coerce.number({ invalid_type_error: "Prix invalide" }).int("Prix entier (FCFA)").positive("Le prix doit être supérieur à 0"),
  stock: z.coerce.number({ invalid_type_error: "Stock invalide" }).int("Entier requis").min(0, "Stock ≥ 0").max(100000),
  lowStockAt: z.coerce.number({ invalid_type_error: "Seuil invalide" }).int("Entier requis").min(0).max(100000),
  published: z.boolean(),
  length: dim, width: dim, height: dim,
}).refine((v) => [v.length, v.width, v.height].every((x) => x === undefined) || [v.length, v.width, v.height].every((x) => x !== undefined), { message: "Renseignez les trois dimensions ou aucune", path: ["length"] });
type V = z.input<typeof schema>;
type Out = z.output<typeof schema>;

const KIND: Record<StockMove["kind"], string> = { INITIAL: "Stock initial", ADJUSTMENT: "Ajustement", SALE: "Vente (colis collecté)" };

function Form({ initial, moves, onSaved }: { initial?: OwnProduct | undefined; moves?: StockMove[] | undefined; onSaved?: (p: OwnProduct) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const d = initial?.dimensionsMm;
  // La taxonomie vient du serveur : aucune catégorie ni aucun attribut n'est codé en dur dans ce formulaire.
  const tax = useQuery({ queryKey: ["taxonomy"], queryFn: () => api.taxonomy(), staleTime: 5 * 60_000 });
  const [attrs, setAttrs] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial?.attributes ?? {}).map(([k, v]) => [k, String(v)])));
  const { register, handleSubmit, watch, formState: { errors, isDirty } } = useForm<V, unknown, Out>({
    resolver: zodResolver(schema),
    defaultValues: initial
      ? { title: initial.title, category: initial.categoryId, brand: initial.brand, description: initial.description, sku: initial.sku, priceMinor: initial.priceMinor, stock: initial.onHand, lowStockAt: initial.lowStockAt, published: initial.published, length: d?.length, width: d?.width, height: d?.height }
      : { stock: 1, lowStockAt: 3, published: true, sku: "", description: "", brand: "", category: "" },
  });
  useEffect(() => {
    if (!isDirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [isDirty]);
  const m = useMutation({
    mutationFn: (v: Out) => {
      const dimensionsMm = v.length && v.width && v.height ? { length: v.length, width: v.width, height: v.height } : null;
      const defs = tax.data?.find((c) => c.id === v.category)?.attributes ?? [];
      const attributes: Record<string, AttributeValue> = {};
      for (const def of defs) {
        const raw = attrs[def.key];
        if (raw === undefined || raw === "") continue;
        attributes[def.key] = def.type === "number" ? Number(raw) : def.type === "boolean" ? raw === "true" : raw;
      }
      const body = { title: v.title, category: v.category, brand: v.brand, attributes, description: v.description, sku: v.sku, priceMinor: v.priceMinor, lowStockAt: v.lowStockAt, published: v.published, dimensionsMm };
      // En modification, le stock se corrige depuis l'écran Stock (avec justification) ; la fiche envoie la version lue pour éviter d'écraser un autre changement.
      return initial ? api.seller.updateProduct(initial.id, { ...body, expectedUpdatedAt: initial.updatedAt }) : api.seller.createProduct({ ...body, stock: v.stock });
    },
    onSuccess: (p) => { onSaved?.(p); void qc.invalidateQueries({ queryKey: ["seller"] }); if (!initial) nav(`/produits/${p.id}`, { replace: true, state: { created: true } }); },
  });
  const w = watch();
  const price = Number(w.priceMinor);
  const node = tax.data?.find((c) => c.id === w.category);
  const showDims = !!node?.capabilities.includes("spatial_placement") || !!initial?.dimensionsMm;
  const conflict = m.error instanceof ApiError && m.error.code === "CONFLICT";
  return (
    <form className="grid gap-6 lg:grid-cols-[1fr_20rem]" onSubmit={handleSubmit((v) => m.mutate(v))} noValidate aria-label={initial ? "Modifier le produit" : "Nouveau produit"}>
      <div className="space-y-6">
        {m.error && <Alert tone="danger">{m.error instanceof ApiError ? m.error.message : "Enregistrement impossible"}{conflict && <> <Link className="underline" to={`/produits/${initial?.id}`} reloadDocument>Recharger la fiche</Link></>}</Alert>}
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Informations générales</h2>
          <TextField label="Titre" error={errors.title?.message} {...register("title")} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Catégorie" error={errors.category?.message} disabled={tax.isLoading} {...register("category")}>
              <option value="">{tax.isLoading ? "Chargement…" : "Choisir une catégorie"}</option>
              {(tax.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.path.join(" › ")}</option>)}
            </SelectField>
            <TextField label="Marque (facultatif)" error={errors.brand?.message} {...register("brand")} />
          </div>
          <TextField label="Référence vendeur (SKU, facultatif)" error={errors.sku?.message} {...register("sku")} />
          <TextArea label="Description" hint="Décrivez le produit, son usage et ses conditions. Ne promettez que ce qui est vrai : garanties et certifications doivent être exactes." error={errors.description?.message} {...register("description")} />
        </Card>
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Prix et stock</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Prix (FCFA)" inputMode="numeric" hint={Number.isFinite(price) && price > 0 ? `Affiché : ${formatMoney(price)}` : "Prix de vente TTC, entier."} error={errors.priceMinor?.message as string | undefined} {...register("priceMinor")} />
            <TextField label="Seuil d'alerte de stock" inputMode="numeric" hint="Vous serez alerté quand le disponible est ≤ ce seuil." error={errors.lowStockAt?.message as string | undefined} {...register("lowStockAt")} />
          </div>
          {initial ? (
            <p className="text-sm text-ink-soft">Stock physique : <strong className="tabular">{initial.onHand}</strong> · disponible à la vente : <strong className="tabular">{initial.available}</strong>. Pour corriger une quantité (avec justification et historique), allez dans <Link className="font-semibold text-brand-700 underline" to={`/stock?q=${encodeURIComponent(initial.title)}`}>Stock</Link>.</p>
          ) : (
            <TextField label="Stock initial" inputMode="numeric" error={errors.stock?.message as string | undefined} {...register("stock")} />
          )}
          <p className="text-xs text-ink-mute">Prix promotionnels et variantes (taille, couleur…) : pas encore pris en charge par la plateforme — voir « À venir ».</p>
        </Card>
        {node && node.attributes.length > 0 && (
          <Card className="space-y-4">
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-1 text-lg font-semibold">Caractéristiques — {node.path[node.path.length - 1]}</legend>
              <p className="-mt-1 text-xs text-ink-mute sm:col-span-2">Toutes facultatives. Les caractéristiques marquées « conseillé » rendent la fiche plus claire pour l'acheteur.</p>
              {node.attributes.map((def) => <AttributeField key={`${node.id}:${def.key}`} def={def} value={attrs[def.key] ?? ""} onChange={(val) => setAttrs((a) => ({ ...a, [def.key]: val }))} />)}
            </fieldset>
          </Card>
        )}
        {showDims && (
          <Card className="space-y-4">
            <fieldset className="grid grid-cols-3 gap-3">
              <legend className="mb-1 text-lg font-semibold">Dimensions (facultatif)</legend>
              <p className="col-span-3 -mt-1 text-xs text-ink-mute">En millimètres. Utiles pour vérifier qu'un produit tient dans un espace et pour le futur placement dans une pièce.</p>
              <TextField label="Longueur" inputMode="numeric" error={errors.length?.message as string | undefined} {...register("length")} />
              <TextField label="Largeur" inputMode="numeric" error={errors.width?.message as string | undefined} {...register("width")} />
              <TextField label="Hauteur" inputMode="numeric" error={errors.height?.message as string | undefined} {...register("height")} />
            </fieldset>
          </Card>
        )}
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Photos</h2>
          <p className="text-sm text-ink-soft">Le téléversement de photos n'est pas encore disponible (service d'images non branché). Vos clients verront « Photo à venir » ; aucune image n'est stockée par cette page.</p>
        </Card>
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Publication</h2>
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" {...register("published")} /><span><strong>Publier ce produit</strong> (sinon il reste en brouillon). Même publié, il n'apparaît aux clients qu'après validation par l'équipe ÑAKUL DARA ; toute modification du titre, de la description ou du prix le remet en revue.</span></label>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={m.isPending}>{initial ? "Enregistrer les modifications" : "Créer le produit"}</Button>
          <Button type="button" variant="ghost" onClick={() => { if (!isDirty || window.confirm("Abandonner les modifications non enregistrées ?")) nav("/produits"); }}>Annuler</Button>
          {isDirty && <span role="status" className="self-center text-sm text-amber-800">Modifications non enregistrées</span>}
        </div>
      </div>
      <aside className="space-y-4">
        <Card className="space-y-2" aria-label="Aperçu client">
          <p className="text-xs font-semibold uppercase text-ink-mute">Aperçu (ce que voit un client)</p>
          <div className="grid aspect-[16/10] place-items-center rounded-lg bg-brand-50 text-xs font-medium text-brand-800">Photo à venir</div>
          <p className="font-semibold">{w.title || "Titre du produit"}</p>
          <p className="text-sm text-ink-mute">{node ? node.path.join(" › ") : "Catégorie"}{w.brand ? ` · ${w.brand}` : ""}</p>
          <p className="tabular text-lg font-bold">{Number.isFinite(price) && price > 0 ? formatMoney(price) : "— FCFA"}</p>
        </Card>
        {initial && (
          <Card className="space-y-2 text-sm">
            <p className="font-semibold">État de publication</p>
            {initial.visibility.live ? <p className="text-emerald-800">Visible en boutique.</p> : <ul className="list-disc pl-5 text-ink-soft">{initial.visibility.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
            <p className="text-xs text-ink-mute">Dernière modification : {formatDate(initial.updatedAt)}</p>
          </Card>
        )}
        {initial && initial.missingAttributes.length > 0 && (
          <Card className="space-y-1 text-sm" aria-label="Fiche à compléter">
            <p className="font-semibold">Pour une fiche plus complète</p>
            <p className="text-ink-soft">Caractéristiques conseillées non renseignées : {initial.missingAttributes.join(", ")}. (Contrôle automatique des champs vides, pas une analyse par IA.)</p>
          </Card>
        )}
        {moves && moves.length > 0 && (
          <Card className="space-y-2 text-sm"><p className="font-semibold">Derniers mouvements de stock</p>
            <ul className="space-y-1">{moves.slice(0, 5).map((mv) => <li key={mv.id} className="flex justify-between gap-2"><span>{KIND[mv.kind]} <span className="text-xs text-ink-mute">— {mv.reason}</span></span><span className="tabular font-medium">{mv.delta > 0 ? "+" : "−"}{Math.abs(mv.delta)}</span></li>)}</ul>
          </Card>
        )}
      </aside>
    </form>
  );
}

function AttributeField({ def, value, onChange }: { def: AttributeDef; value: string; onChange: (v: string) => void }) {
  const label = `${def.label}${def.unit ? ` (${def.unit})` : ""}${def.recommended ? " — conseillé" : ""}`;
  if (def.type === "enum") return <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Non précisé</option>{def.options?.map((o) => <option key={o} value={o}>{o}</option>)}</SelectField>;
  if (def.type === "boolean") return <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Non précisé</option><option value="true">Oui</option><option value="false">Non</option></SelectField>;
  return <TextField label={label} inputMode={def.type === "number" ? "decimal" : "text"} value={value} onChange={(e) => onChange(e.target.value)} />;
}

export function ProductForm() {
  const { id } = useParams();
  const api = useApi();
  const [saved, setSaved] = useState<OwnProduct | null>(null);
  const q = useQuery({ queryKey: ["seller", "product", id], queryFn: () => api.seller.product(id!), enabled: !!id, retry: false, gcTime: 0, staleTime: 0 });
  if (!id) return <Page title="Nouveau produit"><Form /></Page>;
  return (
    <Page title="Modifier le produit" actions={<Link to="/produits" className="text-sm font-semibold text-brand-700 underline">← Retour aux produits</Link>}>
      {saved && <Confirmed onClose={() => setSaved(null)}>Fiche enregistrée par le serveur.{saved.visibility.live ? " Elle est visible en boutique." : ` ${saved.visibility.reasons[0] ?? ""}`}</Confirmed>}
      <QueryBoundary q={q} title="Modifier le produit">{(p) => <Form key={p.updatedAt} initial={p} moves={p.moves} onSaved={setSaved} />}</QueryBoundary>
    </Page>
  );
}
export { Section };
