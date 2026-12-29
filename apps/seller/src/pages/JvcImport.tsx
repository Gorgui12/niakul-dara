import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type ImportResult, type TaxonomyNode } from "@nakul/api-client";
import { Alert, Button, Card, useApi } from "@nakul/ui";
import { Deco, ICONS } from "../components/icons.js";
import {
  buildProducts,
  detectColumns,
  looksLikeJvc,
  matchCategory,
  parseCsv,
  parseIntLoose,
  readXlsx,
  toImportRow,
  type CategoryMatch,
  type JvcProduct,
  type TaxonomyNodeLike,
} from "@nakul/jumia-import";
import { Page } from "../components/ui.js";
import { download, toCsv } from "../lib/csv.js";

const MAX = 500;
const MAX_FILE = 30_000_000;

type Parsed = { name: string; header: string[]; rows: string[][]; sheet: string | null };
type Overrides = Record<number, { price?: string; stock?: string }>;

const toNodes = (nodes: TaxonomyNode[]): TaxonomyNodeLike[] => nodes.map((n) => ({ id: n.id, name: n.name, path: n.path, attributes: n.attributes }));

const readAsText = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(f); });
const readAsBytes = (f: File) => new Promise<ArrayBuffer>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as ArrayBuffer); r.onerror = () => rej(r.error); r.readAsArrayBuffer(f); });

const toInt = (s: string): number | null => {
  const n = parseIntLoose(s);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

export function JvcImport() {
  const api = useApi();
  const qc = useQueryClient();
  const taxonomy = useQuery({ queryKey: ["taxonomy"], queryFn: () => api.taxonomy() });
  const nodes = useMemo(() => (taxonomy.data ? toNodes(taxonomy.data) : null), [taxonomy.data]);
  const nodeById = useMemo(() => new Map((nodes ?? []).map((n) => [n.id, n] as const)), [nodes]);

  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [priceDefault, setPriceDefault] = useState("");
  const [stockDefault, setStockDefault] = useState("");
  const [overrides, setOverrides] = useState<Overrides>({});
  const [report, setReport] = useState<ImportResult | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const cols = useMemo(() => (parsed ? detectColumns(parsed.header) : null), [parsed]);

  const suggestions = useMemo(() => {
    const map: Record<string, CategoryMatch[]> = {};
    if (!parsed || !nodes || !cols) return map;
    const idx = cols.category;
    const distinct = [...new Set(parsed.rows.map((r) => (idx >= 0 ? (r[idx] ?? "").trim() : "")).filter(Boolean))];
    for (const raw of distinct) map[raw] = matchCategory(raw, nodes);
    return map;
  }, [parsed, nodes, cols]);

  const chosenId = (raw: string): string => cats[raw] ?? suggestions[raw]?.[0]?.id ?? "";

  const products = useMemo(() => {
    if (!parsed || !cols || !nodes) return [];
    return buildProducts(parsed.header, parsed.rows, cols, {
      resolveCategory: (raw) => {
        const node = nodeById.get(chosenId(raw));
        return node ? { id: node.id, name: node.name } : null;
      },
      nodes,
    });
  }, [parsed, cols, nodes, nodeById, cats, suggestions]);

  const priceOf = (p: JvcProduct, i: number): number | null => {
    const ov = overrides[i]?.price;
    if (ov !== undefined) return toInt(ov);
    if (p.priceMinor !== null) return p.priceMinor;
    return toInt(priceDefault);
  };
  const stockOf = (p: JvcProduct, i: number): number | null => {
    const ov = overrides[i]?.stock;
    if (ov !== undefined) return toInt(ov);
    if (p.stock !== null) return p.stock;
    return toInt(stockDefault);
  };

  const prepared = useMemo(
    () =>
      products.map((p, i) => {
        const price = priceOf(p, i);
        const stock = stockOf(p, i);
        const row = toImportRow(p);
        row["priceMinor"] = price;
        row["stock"] = stock;
        const missing: string[] = [];
        if (!p.title) missing.push("titre");
        if (!p.categoryId) missing.push("catégorie");
        if (price === null) missing.push("prix");
        if (stock === null) missing.push("stock");
        return { p, row, missing, blocked: p.issues.includes("Référence en double") };
      }),
    [products, overrides, priceDefault, stockDefault],
  );

  const blocked = prepared.filter((x) => x.missing.length > 0);
  const dupes = prepared.filter((x) => x.blocked);
  const unmatched = Object.keys(suggestions).filter((raw) => !chosenId(raw));
  const canVerify = prepared.length > 0 && blocked.length === 0 && dupes.length === 0;

  const run = useMutation({
    mutationFn: (dryRun: boolean) => api.seller.importProducts(prepared.map((x) => x.row), dryRun),
    onSuccess: (r) => { setReport(r); if (!r.dryRun) void qc.invalidateQueries({ queryKey: ["seller"] }); },
  });

  async function onFile(f: File | undefined) {
    setReport(null); setReadError(null); setParsed(null); setCats({}); setOverrides({}); setPriceDefault(""); setStockDefault(""); run.reset();
    if (!f) return;
    if (f.size > MAX_FILE) { setReadError("Fichier trop volumineux (30 Mo maximum)."); return; }
    const accept = (table: string[][], sheet: string | null) => {
      const header = table[0]!;
      if (!looksLikeJvc(detectColumns(header))) { setReadError("Ce fichier ne ressemble pas à un export Jumia Vendor Center (colonnes Name, SellerSKU, PrimaryCategory… introuvables)."); return; }
      if (table.length - 1 > MAX) { setReadError(`Trop de lignes (${table.length - 1}). L'import accepte ${MAX} produits maximum : découpez le fichier en lots.`); return; }
      setParsed({ name: f.name, header, rows: table.slice(1), sheet });
    };
    try {
      if (/\.xlsx$/i.test(f.name)) {
        const wb = await readXlsx(new Uint8Array(await readAsBytes(f)));
        const sheet = wb.names.find((n) => looksLikeJvc(detectColumns(wb.rows(n)[0] ?? []))) ?? (wb.names.includes("Upload Template") ? "Upload Template" : wb.names[0]);
        if (!sheet) { setReadError(`Classeur sans feuille exploitable. Feuilles : ${wb.names.join(", ")}.`); return; }
        const table = wb.rows(sheet);
        if (table.length < 2) { setReadError(`La feuille « ${sheet} » est vide.`); return; }
        accept(table, sheet);
      } else {
        const table = parseCsv(await readAsText(f));
        if (table.length < 2) { setReadError("Le fichier doit contenir une ligne d'en-tête et au moins une ligne de produit."); return; }
        accept(table, null);
      }
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "Fichier illisible.");
    }
  }

  const setOverride = (i: number, key: "price" | "stock", value: string) => {
    setOverrides((o) => ({ ...o, [i]: { ...o[i], [key]: value } }));
    setReport(null);
  };
  const setCat = (raw: string, id: string) => { setCats((c) => ({ ...c, [raw]: id })); setReport(null); };

  const errorReport = () => report && download("rapport-import-jumia.csv", toCsv([["ligne_fichier", "statut", "erreur"], ...report.results.map((r) => [r.line + 1, r.ok ? "ok" : "refusée", r.error ?? ""])]));
  const real = report && !report.dryRun;

  return (
    <Page title="Importer depuis Jumia" actions={<Link to="/produits" className="text-sm font-semibold text-brand-700 underline">← Retour aux produits</Link>}>
      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">1. Exporter votre catalogue depuis Jumia Vendor Center</h2>
        <p className="text-sm text-ink-soft">Dans Jumia Vendor Center, téléchargez votre fichier de catalogue (.xlsx ou .csv) puis importez-le ici tel quel. L'assistant lit les colonnes Jumia (Name_FR, SellerSKU, PrimaryCategory…), associe chaque catégorie Jumia à une catégorie ÑAKUL DARA, convertit les caractéristiques (stockage, RAM, état…) et vous fait saisir le prix et le stock, absents de l'export Jumia.</p>
        <Link to="/produits/import" className="text-sm font-semibold text-brand-700 underline">Importer un fichier CSV classique à la place</Link>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">2. Choisir le fichier</h2>
        <label htmlFor="jvc" className="block text-sm font-medium">Fichier Jumia (.xlsx ou .csv)</label>
        <input id="jvc" type="file" accept=".xlsx,.csv,.txt,text/csv" onChange={(e) => void onFile(e.target.files?.[0])} className="block w-full text-sm" />
        {readError && <Alert tone="danger">{readError}</Alert>}
        {parsed && <p className="text-sm text-ink-soft"><strong>{parsed.name}</strong> : {parsed.rows.length} produit{parsed.rows.length > 1 ? "s" : ""} détecté{parsed.rows.length > 1 ? "s" : ""}{parsed.sheet ? `, feuille « ${parsed.sheet} »` : ""}.</p>}
      </Card>

      {parsed && taxonomy.isLoading && <Card><p className="text-sm text-ink-soft">Chargement des catégories…</p></Card>}
      {parsed && taxonomy.isError && (
        <Alert tone="danger">Impossible de charger les catégories. <button className="inline-flex items-center gap-1 underline" onClick={() => void taxonomy.refetch()}><Deco icon={ICONS.RefreshCw} size={14} />Réessayer</button></Alert>
      )}

      {parsed && nodes && Object.keys(suggestions).length > 0 && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">3. Catégories Jumia → ÑAKUL DARA</h2>
          <p className="text-sm text-ink-soft">L'assistant propose une correspondance pour chaque catégorie Jumia de votre fichier. Vérifiez-la : elle détermine les caractéristiques proposées et la visibilité de vos produits.</p>
          {Object.keys(suggestions).map((raw) => (
            <div key={raw} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <p className="text-sm font-medium">{raw}</p>
              <span aria-hidden className="text-ink-mute">→</span>
              <select aria-label={`Catégorie ÑAKUL DARA pour « ${raw} »`} value={chosenId(raw)} onChange={(e) => setCat(raw, e.target.value)} className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="">— Aucune catégorie —</option>
                {(suggestions[raw] ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}{m.score >= 0.7 ? "" : " (suggestion approximative)"}</option>)}
              </select>
            </div>
          ))}
          {unmatched.length > 0 && <Alert tone="warning">{unmatched.length} catégorie{unmatched.length > 1 ? "s" : ""} sans correspondance : choisissez une catégorie ÑAKUL DARA pour les produits concernés avant de continuer.</Alert>}
        </Card>
      )}

      {prepared.length > 0 && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">4. Prix et stock</h2>
          <p className="text-sm text-ink-soft">L'export Jumia ne contient ni prix ni quantité. Saisissez des valeurs appliquées à toutes les lignes qui n'en ont pas, puis ajustez ligne par ligne dans le tableau si besoin. Prix en FCFA entiers.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="def-price" className="mb-1 block text-sm font-medium">Prix par défaut (FCFA)</label>
              <input id="def-price" inputMode="numeric" value={priceDefault} onChange={(e) => { setPriceDefault(e.target.value); setReport(null); }} className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="150000" />
            </div>
            <div>
              <label htmlFor="def-stock" className="mb-1 block text-sm font-medium">Stock par défaut</label>
              <input id="def-stock" inputMode="numeric" value={stockDefault} onChange={(e) => { setStockDefault(e.target.value); setReport(null); }} className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="5" />
            </div>
          </div>
          {blocked.length > 0 && (
            <Alert tone="warning">{blocked.length} produit{blocked.length > 1 ? "s" : ""} sans prix, stock ou catégorie : complétez-les avant la vérification.</Alert>
          )}
          {dupes.length > 0 && (
            <Alert tone="danger">{dupes.length} référence{dupes.length > 1 ? "s" : ""} en double dans le fichier : corrigez le fichier Jumia ou retirez les doublons, le serveur refuse les références en double.</Alert>
          )}
          <div role="region" tabIndex={0} aria-label="Aperçu des produits (défilable)" className="max-h-[32rem] overflow-auto">
            <table className="w-full text-left text-xs">
              <caption className="mb-1 text-left text-sm font-medium">Produits détectés ({prepared.length})</caption>
              <thead className="sticky top-0 bg-mist"><tr>
                <th className="p-2">Produit</th><th className="p-2">Catégorie ÑAKUL DARA</th><th className="p-2">Prix (FCFA)</th><th className="p-2">Stock</th><th className="p-2">Caractéristiques</th><th className="p-2">À faire</th>
              </tr></thead>
              <tbody>
                {prepared.map((x, i) => (
                  <tr key={i} className="border-t border-slate-100 align-top">
                    <td className="max-w-[16rem] p-2"><p className="font-medium">{x.p.title || <span className="text-red-700">Titre manquant</span>}</p>{x.p.brand && <p className="text-ink-mute">{x.p.brand}</p>}{x.p.sku && <p className="text-ink-mute">{x.p.sku}</p>}</td>
                    <td className="p-2">
                      <select aria-label={`Catégorie — ligne ${x.p.line}`} value={chosenId(x.p.jvcCategory)} onChange={(e) => setCat(x.p.jvcCategory, e.target.value)} className="block w-full rounded-lg border border-slate-300 px-2 py-1 text-xs">
                        <option value="">— Aucune —</option>
                        {(suggestions[x.p.jvcCategory] ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </td>
                    <td className="p-2"><input aria-label={`Prix (FCFA) — ligne ${x.p.line}`} inputMode="numeric" value={overrides[i]?.price ?? String(priceOf(x.p, i) ?? "")} onChange={(e) => setOverride(i, "price", e.target.value)} className="block w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs" /></td>
                    <td className="p-2"><input aria-label={`Stock — ligne ${x.p.line}`} inputMode="numeric" value={overrides[i]?.stock ?? String(stockOf(x.p, i) ?? "")} onChange={(e) => setOverride(i, "stock", e.target.value)} className="block w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs" /></td>
                    <td className="max-w-[12rem] p-2 text-ink-soft">{Object.entries(x.p.attributes).map(([k, v]) => `${k} : ${String(v)}`).join(" · ") || "—"}</td>
                    <td className="max-w-[12rem] p-2">{x.missing.length > 0 && <p className="text-red-700">{x.missing.join(", ")}</p>}{x.blocked && <p className="text-red-700">référence en double</p>}{x.missing.length === 0 && !x.blocked && <span className="text-ink-mute">prêt</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button loading={run.isPending && run.variables === true} disabled={!canVerify || run.isPending} onClick={() => run.mutate(true)}><Deco icon={ICONS.ScanSearch} size={16} />5. Vérifier le fichier (rien n'est créé)</Button>
        </Card>
      )}

      {run.error && <Alert tone="danger">{run.error instanceof ApiError ? run.error.message : "Import impossible"}</Alert>}

      {report && (
        <Card className="space-y-3" aria-label="Rapport">
          <h2 className="text-lg font-semibold">{real ? "Résultat de l'import" : "Résultat de la vérification"}</h2>
          {real
            ? report.invalid === 0 ? <Alert tone="success">{report.created} produit{report.created > 1 ? "s" : ""} créé{report.created > 1 ? "s" : ""}, en attente de modération.</Alert>
              : <Alert tone="warning"><strong>Import partiel :</strong> {report.created} créé{report.created > 1 ? "s" : ""}, {report.invalid} refusée{report.invalid > 1 ? "s" : ""}. Corrigez ces lignes puis réimportez-les.</Alert>
            : report.invalid === 0 ? <Alert tone="success">Les {report.total} lignes sont valides.</Alert> : <Alert tone="warning">{report.valid} ligne{report.valid > 1 ? "s" : ""} valide{report.valid > 1 ? "s" : ""}, {report.invalid} à corriger. Seules les lignes valides seront importées.</Alert>}
          {report.invalid > 0 && (
            <div className="max-h-72 overflow-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Lignes refusées</caption><thead><tr><th className="p-2">Ligne du fichier</th><th className="p-2">Problème</th></tr></thead>
              <tbody>{report.results.filter((r) => !r.ok).map((r) => <tr key={r.line} className="border-t border-slate-100"><td className="tabular p-2">{r.line + 1}</td><td className="p-2">{r.error}</td></tr>)}</tbody></table></div>
          )}
          <div className="flex flex-wrap gap-2">
            {!real && report.valid > 0 && <Button loading={run.isPending} onClick={() => run.mutate(false)}><Deco icon={ICONS.Upload} size={16} />{`Importer les ${report.valid} ligne${report.valid > 1 ? "s" : ""} valide${report.valid > 1 ? "s" : ""}`}</Button>}
            {report.invalid > 0 && <Button variant="secondary" onClick={errorReport}><Deco icon={ICONS.Download} size={16} />Télécharger le rapport d'erreurs</Button>}
            {real && <Link to="/produits" className="inline-flex items-center gap-1.5 self-center text-sm font-semibold text-brand-700 underline"><Deco icon={ICONS.ArrowRight} size={14} />Voir mes produits</Link>}
          </div>
        </Card>
      )}
    </Page>
  );
}
