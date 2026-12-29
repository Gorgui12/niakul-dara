import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, type ImportResult } from "@nakul/api-client";
import { Alert, Button, Card, useApi } from "@nakul/ui";
import { Page } from "../components/ui.js";
import { Deco, ICONS } from "../components/icons.js";
import { IMPORT_FIELDS, TEMPLATE, autoMap, buildRows, download, parseCsv, toCsv, type ImportKey } from "../lib/csv.js";

const MAX = 500;

export function Import() {
  const api = useApi();
  const qc = useQueryClient();
  const [file, setFile] = useState<{ name: string; table: string[][] } | null>(null);
  const [map, setMap] = useState<Record<ImportKey, number> | null>(null);
  const [report, setReport] = useState<ImportResult | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const header = file?.table[0] ?? [];
  const data = useMemo(() => file?.table.slice(1) ?? [], [file]);
  const rows = useMemo(() => (map ? buildRows(data, map) : []), [data, map]);
  const missing = map ? IMPORT_FIELDS.filter((f) => f.required && map[f.key] < 0) : [];
  const tooMany = data.length > MAX;

  const run = useMutation({
    mutationFn: (dryRun: boolean) => api.seller.importProducts(rows, dryRun),
    onSuccess: (r) => { setReport(r); if (!r.dryRun) void qc.invalidateQueries({ queryKey: ["seller"] }); },
  });

  async function onFile(f: File | undefined) {
    setReport(null); setReadError(null); run.reset();
    if (!f) return;
    if (f.size > 2_000_000) { setReadError("Fichier trop volumineux (2 Mo maximum)."); return; }
    if (!/\.(csv|txt)$/i.test(f.name)) { setReadError("Format non pris en charge : enregistrez votre tableur au format CSV (Fichier → Enregistrer sous → CSV)."); return; }
    const text = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(f); });
    const table = parseCsv(text);
    if (table.length < 2) { setReadError("Le fichier doit contenir une ligne d'en-tête et au moins une ligne de produit."); return; }
    setFile({ name: f.name, table }); setMap(autoMap(table[0]!));
  }

  const errorReport = () => report && download("rapport-import.csv", toCsv([["ligne_fichier", "statut", "erreur"], ...report.results.map((r) => [r.line + 1, r.ok ? "ok" : "refusée", r.error ?? ""])]));
  const real = report && !report.dryRun;

  return (
    <Page title="Importer des produits" actions={<Link to="/produits" className="text-sm font-semibold text-brand-700 underline">← Retour aux produits</Link>}>
      <Card className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.FileSpreadsheet} size={19} className="text-brand-600" />1. Préparer le fichier</h2>
        <p className="text-sm text-ink-soft">Format CSV (séparateur « ; » ou « , »), {MAX} produits maximum par import. Prix en FCFA entiers. Les produits importés passent en modération comme les autres. Les fichiers Excel (.xlsx) ne sont pas lus : enregistrez-les en CSV.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={() => download("modele-import-produits.csv", TEMPLATE)}><Deco icon={ICONS.Download} size={16} />Télécharger le modèle</Button>
          <Link to="/produits/import-jumia" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 underline"><Deco icon={ICONS.FileSpreadsheet} size={15} />Vous venez de Jumia ? Utilisez l'assistant d'import Jumia (.xlsx accepté)</Link>
        </div>
      </Card>
      <Card className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.FileUp} size={19} className="text-brand-600" />2. Choisir le fichier</h2>
        <label className="block text-sm font-medium" htmlFor="csv">Fichier CSV</label>
        <input id="csv" type="file" accept=".csv,.txt,text/csv" onChange={(e) => void onFile(e.target.files?.[0])} className="block w-full text-sm" />
        {readError && <Alert tone="danger">{readError}</Alert>}
        {file && <p className="text-sm text-ink-soft"><strong>{file.name}</strong> : {data.length} ligne{data.length > 1 ? "s" : ""} de produits détectée{data.length > 1 ? "s" : ""}.</p>}
        {tooMany && <Alert tone="danger">Trop de lignes ({data.length}). Découpez le fichier en lots de {MAX} maximum.</Alert>}
      </Card>

      {file && map && (
        <Card className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Deco icon={ICONS.Link2} size={19} className="text-brand-600" />3. Faire correspondre les colonnes</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {IMPORT_FIELDS.map((f) => (
              <div key={f.key}>
                <label htmlFor={`m-${f.key}`} className="mb-1 block text-sm font-medium">{f.label}{f.required ? " *" : ""}</label>
                <select id={`m-${f.key}`} className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={map[f.key]} onChange={(e) => { setMap({ ...map, [f.key]: Number(e.target.value) }); setReport(null); }}>
                  <option value={-1}>— Aucune colonne —</option>
                  {header.map((h, i) => <option key={i} value={i}>{h || `Colonne ${i + 1}`}</option>)}
                </select>
              </div>
            ))}
          </div>
          {missing.length > 0 && <Alert tone="warning">Colonnes obligatoires non associées : {missing.map((m) => m.label).join(", ")}.</Alert>}
          <div role="region" tabIndex={0} aria-label="Aperçu du fichier (défilable)" className="overflow-x-auto"><table className="w-full text-left text-xs"><caption className="mb-1 text-left text-sm font-medium">Aperçu des 5 premières lignes (telles qu'elles seront envoyées)</caption>
            <thead className="bg-mist"><tr>{IMPORT_FIELDS.map((f) => <th key={f.key} className="p-2">{f.label}</th>)}</tr></thead>
            <tbody>{rows.slice(0, 5).map((r, i) => <tr key={i} className="border-t border-slate-100">{IMPORT_FIELDS.map((f) => <td key={f.key} className="max-w-[10rem] truncate p-2">{r[f.key] === null || r[f.key] === undefined || r[f.key] === "" ? <span className="text-red-700">—</span> : String(r[f.key])}</td>)}</tr>)}</tbody></table></div>
          <Button loading={run.isPending && run.variables === true} disabled={missing.length > 0 || tooMany || run.isPending} onClick={() => run.mutate(true)}><Deco icon={ICONS.ScanSearch} size={16} />4. Vérifier le fichier (rien n'est créé)</Button>
        </Card>
      )}

      {run.error && <Alert tone="danger">{run.error instanceof ApiError ? run.error.message : "Import impossible"}</Alert>}

      {report && (
        <Card className="space-y-3" aria-label="Rapport">
          <h2 className="text-lg font-semibold">{real ? "Résultat de l'import" : "Résultat de la vérification"}</h2>
          {real
            ? report.invalid === 0 ? <Alert tone="success">{report.created} produit{report.created > 1 ? "s" : ""} créé{report.created > 1 ? "s" : ""}, en attente de modération.</Alert>
              : <Alert tone="warning"><strong>Import partiel :</strong> {report.created} créé{report.created > 1 ? "s" : ""}, {report.invalid} refusée{report.invalid > 1 ? "s" : ""}. Corrigez ces lignes dans votre fichier puis réimportez-les (les lignes déjà créées seraient refusées si leur référence existe).</Alert>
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
