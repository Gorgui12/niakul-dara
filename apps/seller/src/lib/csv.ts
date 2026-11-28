/** CSV : lecture tolérante (virgule ou point-virgule, guillemets, BOM) et écriture sûre (anti-injection de formules). */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** Une cellule qui commence par = + - @ serait interprétée comme formule par un tableur : on la neutralise. */
const safe = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  const cell = (v: string | number | null | undefined) => {
    const s = safe(v === null || v === undefined ? "" : String(v));
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(";")).join("\r\n")}\r\n`;
}

export function download(filename: string, content: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nombre entier lisible dans un fichier (« 12 500 », « 12500 FCFA ») ; NaN si ambigu (décimales, texte). */
export function parseIntLoose(v: string): number {
  const s = v.replace(/[\s  ]/g, "").replace(/fcfa|xof|f$/i, "");
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

export const IMPORT_FIELDS = [
  { key: "title", label: "Titre", required: true, aliases: ["titre", "title", "nom", "produit", "name"] },
  { key: "category", label: "Catégorie", required: true, aliases: ["categorie", "catégorie", "category"] },
  { key: "priceMinor", label: "Prix (FCFA)", required: true, aliases: ["prix", "prix_fcfa", "price", "prix fcfa"] },
  { key: "stock", label: "Stock", required: true, aliases: ["stock", "quantite", "quantité", "qty"] },
  { key: "description", label: "Description", required: false, aliases: ["description", "desc"] },
  { key: "sku", label: "Référence (SKU)", required: false, aliases: ["reference", "référence", "sku", "ref", "réf"] },
  { key: "brand", label: "Marque", required: false, aliases: ["marque", "brand"] },
  { key: "lowStockAt", label: "Seuil d'alerte", required: false, aliases: ["seuil_alerte", "seuil", "alerte"] },
] as const;
export type ImportKey = (typeof IMPORT_FIELDS)[number]["key"];

export function autoMap(header: string[]): Record<ImportKey, number> {
  const norm = (s: string) => s.trim().toLowerCase();
  const map = {} as Record<ImportKey, number>;
  for (const f of IMPORT_FIELDS) map[f.key] = header.findIndex((h) => (f.aliases as readonly string[]).includes(norm(h)));
  return map;
}

export function buildRows(data: string[][], map: Record<ImportKey, number>): Array<Record<string, unknown>> {
  return data.map((r) => {
    const at = (k: ImportKey) => (map[k] >= 0 ? (r[map[k]] ?? "").trim() : "");
    const out: Record<string, unknown> = { title: at("title"), category: at("category"), description: at("description"), sku: at("sku"), brand: at("brand") };
    const price = at("priceMinor"), stock = at("stock"), low = at("lowStockAt");
    out["priceMinor"] = price === "" ? null : parseIntLoose(price);
    out["stock"] = stock === "" ? null : parseIntLoose(stock);
    if (low !== "") out["lowStockAt"] = parseIntLoose(low);
    // NaN n'est pas du JSON valide : on envoie null et le serveur rejette la ligne avec son message.
    for (const k of ["priceMinor", "stock", "lowStockAt"]) if (typeof out[k] === "number" && Number.isNaN(out[k])) out[k] = null;
    return out;
  });
}

export const TEMPLATE = toCsv([
  ["titre", "categorie", "prix_fcfa", "stock", "description", "reference", "marque", "seuil_alerte"],
  ["Fauteuil en rotin", "Salon", 45000, 6, "Fauteuil tressé main, assise confortable.", "FAU-001", "Artisanat du Sénégal", 2],
  ["Robe en wax", "Mode femme", 18000, 20, "Robe en tissu wax, coupe droite.", "ROB-001", "", 3],
]);
