/**
 * Lecture/Ǹcriture CSV tolǸrante, sans dǸpendance externe.
 * UtilisǸe par l'assistant d'import Jumia (navigateur) et par l'outil de conversion (Node).
 * L'Ǹcriture neutralise les formules (`=`, `+`, `-`, `@`) pour Ǹviter l'injection CSV.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; }
      } else { cell += c; }
    } else if (c === '"') {
      quoted = true;
    } else if (c === delim) {
      row.push(cell); cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += c;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export function toCsv(rows: Array<Array<string | number | null | undefined>>, delim = ";"): string {
  const cell = (v: string | number | null | undefined) => {
    const s = safe(v === null || v === undefined ? "" : String(v));
    return /["\n\r]/.test(s) || s.includes(delim) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${rows.map((r) => r.map(cell).join(delim)).join("\r\n")}\r\n`;
}

/** Entier lisible dans un fichier : �� 12 500 �� -> 12500 ; NaN si dǸcimal ambigu ou texte. */
export function parseIntLoose(v: string): number {
  const s = (v ?? "").replace(/[\s\u00A0\u202F,]/g, "").replace(/fcfa|xof|f$/i, "");
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

/** Montant JVC : accepte �� 1 200 000 ��, �� 1200000.00 �� ; NaN si non entier de FCFA. */
export function parseMoney(v: string): number {
  const s = (v ?? "").replace(/[\s\u00A0\u202F]/g, "").replace(/fcfa|xof|f$/i, "").trim();
  if (/^\d+$/.test(s)) return Number(s);
  const dec = /^(\d+)[.,]0+$/.exec(s);
  return dec ? Number(dec[1]) : NaN;
}
