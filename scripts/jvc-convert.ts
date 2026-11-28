/**
 * Outil en ligne de commande : convertit un catalogue Jumia Vendor Center (JVC) au format d'import ÑAKUL DARA.
 *
 *   pnpm tsx scripts/jvc-convert.ts <fichier.xlsx|fichier.csv> [sortie.csv] [--sheet "Nom"] [--all]
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  buildProducts,
  detectColumns,
  looksLikeJvc,
  matchCategory,
  parseCsv,
  readXlsx,
  toCsv,
  type CategoryMatch,
  type TaxonomyNodeLike,
} from "../packages/jumia-import/src/index.ts";
import { DEFAULT_TAXONOMY, type CategoryDef } from "../packages/marketplace/src/taxonomy.ts";

const MAX_ONLINE = 500;

function toNodes(categories: readonly CategoryDef[]): TaxonomyNodeLike[] {
  const byId = new Map(categories.map((c) => [c.id, c] as const));
  const pathOf = (c: CategoryDef): string[] => {
    const names: string[] = [c.name];
    let p = c.parentId ? byId.get(c.parentId) : undefined;
    while (p) { names.unshift(p.name); p = p.parentId ? byId.get(p.parentId) : undefined; }
    return names;
  };
  return categories.map((c) => ({ id: c.id, name: c.name, path: pathOf(c), aliases: c.aliases, attributes: c.attributes }));
}

function usage(message?: string): never {
  if (message) console.error(`Erreur : ${message}`);
  console.error("Usage : pnpm tsx scripts/jvc-convert.ts <fichier.xlsx|csv> [sortie.csv] [--sheet \"Nom\"] [--all]");
  process.exit(1);
}

async function loadTable(input: string, sheet?: string): Promise<{ header: string[]; rows: string[][] }> {
  const bytes = readFileSync(input);
  if (/\.xlsx$/i.test(input)) {
    const wb = await readXlsx(new Uint8Array(bytes));
    const target = sheet
      ?? wb.names.find((name) => looksLikeJvc(detectColumns(wb.rows(name)[0] ?? [])))
      ?? (wb.names.includes("Upload Template") ? "Upload Template" : wb.names[0]);
    if (!target) throw new Error(`Aucune feuille exploitable. Feuilles : ${wb.names.join(", ")}`);
    const sheetRows = wb.rows(target);
    if (sheetRows.length < 2) throw new Error(`Feuille « ${target} » vide.`);
    return { header: sheetRows[0]!, rows: sheetRows.slice(1) };
  }
  const table = parseCsv(bytes.toString("utf8"));
  if (table.length < 2) throw new Error("Fichier doit contenir en-tête + au moins 1 ligne.");
  return { header: table[0]!, rows: table.slice(1) };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.includes(`--${name}`);
  const value = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--sheet"));
  const [input, output] = positional;
  if (!input) usage();
  const { header, rows } = await loadTable(input, value("sheet"));
  const cols = detectColumns(header);
  if (!looksLikeJvc(cols)) throw new Error("En-tête JVC non reconnu.");
  const nodes = toNodes(DEFAULT_TAXONOMY);
  const catIndex = cols.category;
  const distinct = [...new Set(rows.map((r) => (catIndex >= 0 ? (r[catIndex] ?? "").trim() : "")).filter(Boolean))];
  const suggestions = new Map<string, CategoryMatch[]>();
  const chosen = new Map<string, { id: string; name: string } | null>();
  for (const category of distinct) {
    const matches = matchCategory(category, nodes);
    suggestions.set(category, matches);
    chosen.set(category, matches[0] ? { id: matches[0].id, name: matches[0].name } : null);
  }
  const products = buildProducts(header, rows, cols, { resolveCategory: (raw) => chosen.get(raw) ?? null, nodes });
  if (products.length > MAX_ONLINE && !flag("all")) {
    throw new Error(`${products.length} lignes > ${MAX_ONLINE}. Utilisez --all ou découpez.`);
  }
  const outPath = output ?? `${input.replace(/\.[^.]+$/, "")}.nakul.csv`;
  const outRows: Array<Array<string | number>> = [["titre", "categorie", "prix_fcfa", "stock", "description", "reference"]];
  for (const p of products) outRows.push([p.title, p.categoryName, "", "", p.description, p.sku]);
  writeFileSync(outPath, toCsv(outRows), "utf8");
  const reportPath = `${outPath.replace(/\.csv$/i, "")}.rapport.csv`;
  const report: Array<Array<string | number>> = [["ligne", "problemes", "categorie_jvc", "categorie_plateforme"]];
  for (const p of products) if (p.issues.length) report.push([p.line, p.issues.join(" ; "), p.jvcCategory, p.categoryName]);
  writeFileSync(reportPath, toCsv(report), "utf8");
  console.log(`${products.length} produits → ${outPath}`);
  console.log(`${products.filter((p) => p.issues.length).length} à compléter → ${reportPath}`);
}

main().catch((e: unknown) => usage(e instanceof Error ? e.message : String(e)));
