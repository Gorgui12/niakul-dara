import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError, cloudinaryDisplayUrl, type AttributeDef, type AttributeValue, type OwnProduct, type ProductImage, type StockMove } from "@nakul/api-client";
import { Alert, Button, Card, SelectField, TextArea, TextField, formatDate, formatMoney, useApi } from "@nakul/ui";
import { Confirmed, Page, QueryBoundary, Section } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";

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
const photoUrl = (url: string) => cloudinaryDisplayUrl(url, 800) ?? url;

function Form({ initial, moves, onSaved }: { initial?: OwnProduct | undefined; moves?: StockMove[] | undefined; onSaved?: (p: OwnProduct) => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const d = initial?.dimensionsMm;
  // La taxonomie vient du serveur : aucune catégorie ni aucun attribut n'est codé en dur dans ce formulaire.
  const tax = useQuery({ queryKey: ["taxonomy"], queryFn: () => api.taxonomy(), staleTime: 5 * 60_000 });
  const [attrs, setAttrs] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial?.attributes ?? {}).map(([k, v]) => [k, String(v)])));
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [photosError, setPhotosError] = useState<string | null>(null);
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
    mutationFn: async (v: Out) => {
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
      let saved = initial ? await api.seller.updateProduct(initial.id, { ...body, expectedUpdatedAt: initial.updatedAt }) : await api.seller.createProduct({ ...body, stock: v.stock });
      setPhotosError(null);
      if (!initial && pendingFiles.length > 0) {
        for (const file of pendingFiles) {
          try {
            const dataUrl = await readAsDataUrl(file);
            saved = await api.seller.uploadProductImage(saved.id, dataUrl, saved.title);
          } catch (e) {
            setPhotosError(`Produit enregistré, mais une photo n'a pas pu être envoyée : ${e instanceof ApiError ? e.message : e instanceof Error ? e.message : "erreur"}`);
            break;
          }
        }
      }
      return saved;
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
          {initial ? <ImagesEditor product={initial} /> : (
            <div className="space-y-3">
              <p className="text-sm text-ink-soft">JPEG, PNG ou WebP. 5 Mo max par image, 8 maximum. Les photos seront envoyées dès la création du produit.</p>
              {photosError && <Alert tone="danger">{photosError}</Alert>}
              {pendingFiles.length > 0 && (
                <ul className="space-y-1 text-xs text-ink-soft">
                  {pendingFiles.map((f, i) => <li key={`${f.name}-${i}`}>{f.name} ({Math.ceil(f.size / 1024)} Ko)</li>)}
                </ul>
              )}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (!files.length) return;
                  const bad = files.find((f) => f.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(f.type));
                  if (bad) { setPhotosError(`${bad.name} : JPEG, PNG ou WebP, 5 Mo maximum.`); return; }
                  if (pendingFiles.length + files.length > 8) { setPhotosError("8 photos maximum."); return; }
                  setPhotosError(null);
                  setPendingFiles((prev) => [...prev, ...files]);
                }} />
                {pendingFiles.length > 0 ? "Ajouter d'autres photos" : "Choisir des photos"}
              </label>
            </div>
          )}
        </Card>
        <Card className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.Eye} size={19} className="text-brand-600" />Publication</h2>
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" {...register("published")} /><span><strong>Publier ce produit</strong> (sinon il reste en brouillon). Même publié, il n'apparaît aux clients qu'après validation par l'équipe ÑAKUL DARA ; toute modification du titre, de la description ou du prix le remet en revue.</span></label>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={m.isPending}><Deco icon={initial ? ICONS.Save : ICONS.Plus} size={16} />{initial ? "Enregistrer les modifications" : "Créer le produit"}</Button>
          <Button type="button" variant="ghost" onClick={() => { if (!isDirty || window.confirm("Abandonner les modifications non enregistrées ?")) nav("/produits"); }}><Deco icon={ICONS.X} size={16} />Annuler</Button>
          {isDirty && <span role="status" className="self-center text-sm text-amber-800">Modifications non enregistrées</span>}
        </div>
      </div>
      <aside className="space-y-4">
        <Card className="space-y-2" aria-label="Aperçu client">
          <p className="text-xs font-semibold uppercase text-ink-mute">Aperçu (ce que voit un client)</p>
          {initial?.images?.[0]?.url
            ? <img src={photoUrl(initial.images[0].url)} alt={initial.images[0].alt || w.title || initial.title} className="aspect-[16/10] w-full rounded-lg object-cover bg-brand-50" />
            : <div className="grid aspect-[16/10] place-items-center rounded-lg bg-brand-50 text-xs font-medium text-brand-800">{pendingFiles.length > 0 ? `${pendingFiles.length} photo${pendingFiles.length > 1 ? "s" : ""} sélectionnée${pendingFiles.length > 1 ? "s" : ""}` : "Photo à venir"}</div>}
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


function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Lecture du fichier impossible"));
    r.readAsDataURL(file);
  });
}

function ImagesEditor({ product }: { product: OwnProduct }) {
  const api = useApi();
  const qc = useQueryClient();
  const [items, setItems] = useState<ProductImage[]>(product.images ?? []);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setItems(product.images ?? []); }, [product.images]);
  const sync = (next: ProductImage[]) => { setItems(next); void qc.invalidateQueries({ queryKey: ["seller"] }); };
  const upload = useMutation({
    mutationFn: async (files: FileList) => {
      let current = items;
      for (const file of Array.from(files)) {
        if (current.length >= 8) throw new Error("8 photos maximum.");
        if (file.size > 5 * 1024 * 1024) throw new Error("Image trop volumineuse (5 Mo max).");
        const dataUrl = await readAsDataUrl(file);
        const p = await api.seller.uploadProductImage(product.id, dataUrl, product.title);
        current = p.images ?? current;
        setItems(current);
      }
      return current;
    },
    onSuccess: (next) => { setMsg(null); sync(next); },
    onError: (e: unknown) => setMsg(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "T?l?versement impossible"),
  });
  const saveOrder = useMutation({
    mutationFn: (next: ProductImage[]) => api.seller.reorderProductImages(product.id, next),
    onSuccess: (p) => { setMsg(null); sync(p.images ?? []); },
    onError: (e: unknown) => setMsg(e instanceof ApiError ? e.message : "Enregistrement impossible"),
  });
  const remove = useMutation({
    mutationFn: (url: string) => api.seller.deleteProductImage(product.id, url),
    onSuccess: (p) => { setMsg(null); sync(p.images ?? []); },
    onError: (e: unknown) => setMsg(e instanceof ApiError ? e.message : "Suppression impossible"),
  });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir; if (j < 0 || j >= items.length) return;
    const next = items.slice();
    const [it] = next.splice(i, 1);
    if (it) next.splice(j, 0, it);
    setItems(next);
    saveOrder.mutate(next);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-soft">JPEG, PNG ou WebP. 5 Mo max par image, 8 maximum. La premi?re image est la photo principale.</p>
      {msg && <Alert tone="danger">{msg}</Alert>}
      {items.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {items.map((img, i) => (
            <li key={img.url} className="space-y-2 rounded-lg border border-line p-2">
              <img src={photoUrl(img.url)} alt={img.alt || product.title} className="aspect-square w-full rounded-md object-cover bg-slate-100" loading="lazy" />
              <p className="text-xs text-ink-mute">{i === 0 ? "Photo principale" : `Photo ${i + 1}`}</p>
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="ghost" disabled={i === 0 || saveOrder.isPending} onClick={() => move(i, -1)}>?</Button>
                <Button type="button" variant="ghost" disabled={i === items.length - 1 || saveOrder.isPending} onClick={() => move(i, 1)}>?</Button>
                <Button type="button" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(img.url)}><Deco icon={ICONS.Trash2} size={15} />Retirer</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-ink-mute">Aucune photo pour l?instant. Vos clients verront ? Photo ? venir ?.</p>}
      <div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => { if (e.target.files?.length) { void upload.mutateAsync(e.target.files).finally(() => { e.target.value = ""; }); } }} />
          {upload.isPending ? "T?l?versement?" : "Ajouter des photos"}
        </label>
      </div>
    </div>
  );
}
