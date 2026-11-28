/**
 * Lecteur XLSX minimal sans dǸpendance : lit le classeur via `unzip`, rǸsout les chaǮnes partagǸes et
 * convertit chaque feuille en tableau de chaǮnes. Les feuilles sont analysǸes �� la demande (une feuille
 * Ǹnorme comme la liste des marques n'est lue que si on la demande).
 */
import { unzip } from "./unzip.js";

export interface Xlsx {
  /** Noms des feuilles dans l'ordre du classeur. */
  names: string[];
  /** Lignes (tableau de cellules texte) d'une feuille, indexǸes par nom. */
  rows(name: string): string[][];
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Concat��ne le texte des balises `<t>` (cha��nes partagǸes / texte enrichi). */
const tText = (xml: string): string => {
  const out: string[] = [];
  const re = /<\s*t\b[^>]*>([\s\S]*?)<\s*\/t\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(decodeEntities(m[1]!));
  return out.join("");
};

const parseSharedStrings = (xml: string): string[] => {
  const out: string[] = [];
  const re = /<\s*si\b([^>]*)>([\s\S]*?)<\s*\/si\s*>|<\s*si\b[^>]*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[2] === undefined ? "" : tText(m[2]));
  return out;
};

const lettersToIndex = (letters: string): number => {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) break;
    n = n * 26 + (code - 64);
  }
  return n - 1;
};

const parseSheet = (xml: string, shared: string[]): string[][] => {
  const rows: string[][] = [];
  const rowRe = /<\s*row\b([^>]*)>([\s\S]*?)<\s*\/row\s*>|<\s*row\b[^>]*\/>/g;
  let r: RegExpExecArray | null;
  while ((r = rowRe.exec(xml))) {
    const body = r[2] ?? "";
    const cells: string[] = [];
    let fallback = 0;
    const cellRe = /<\s*c\b([^>]*?)>([\s\S]*?)<\s*\/c\s*>|<\s*c\b([^>]*?)\/>/g;
    let c: RegExpExecArray | null;
    while ((c = cellRe.exec(body))) {
      const attrs = c[1] ?? c[3] ?? "";
      const inner = c[2] ?? "";
      const refLetters = /r\s*=\s*"([A-Za-z]+)\d*"/.exec(attrs)?.[1];
      const col = refLetters ? lettersToIndex(refLetters) : fallback;
      fallback = col + 1;
      const t = /t\s*=\s*"([^"]+)"/.exec(attrs)?.[1];
      let value = "";
      if (t === "inlineStr") {
        value = tText(inner);
      } else {
        const v = /<\s*v\b[^>]*>([\s\S]*?)<\s*\/v\s*>/.exec(inner)?.[1];
        if (v !== undefined) value = t === "s" ? (shared[Number(v)] ?? "") : decodeEntities(v);
        else if (inner) value = tText(inner);
      }
      while (cells.length < col) cells.push("");
      cells[col] = value;
    }
    rows.push(cells);
  }
  return rows;
};

const parseWorkbookSheets = (xml: string): Array<{ name: string; rid: string }> => {
  const out: Array<{ name: string; rid: string }> = [];
  const re = /<\s*sheet\b([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = m[1] ?? "";
    const name = /name\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    const rid = /r:id\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    if (name !== undefined) out.push({ name: decodeEntities(name), rid: rid ?? "" });
  }
  return out;
};

const parseRels = (xml: string): Map<string, string> => {
  const out = new Map<string, string>();
  const re = /<\s*Relationship\b([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = m[1] ?? "";
    const id = /Id\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    const target = /Target\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    if (id && target) out.set(id, target);
  }
  return out;
};

const resolveTarget = (target: string): string => {
  let t = target.replace(/^\//, "");
  if (!t.startsWith("xl/")) t = `xl/${t}`;
  const parts: string[] = [];
  for (const seg of t.split("/")) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
};

export async function readXlsx(data: Uint8Array): Promise<Xlsx> {
  const files = await unzip(data);
  const dec = new TextDecoder();
  const get = (path: string): string => {
    const f = files.get(path);
    return f ? dec.decode(f) : "";
  };
  const shared = parseSharedStrings(get("xl/sharedStrings.xml"));
  const sheets = parseWorkbookSheets(get("xl/workbook.xml"));
  const rels = parseRels(get("xl/_rels/workbook.xml.rels"));
  const cache = new Map<string, string[][]>();
  return {
    names: sheets.map((s) => s.name),
    rows(name: string): string[][] {
      const cached = cache.get(name);
      if (cached) return cached;
      const sheet = sheets.find((s) => s.name === name);
      if (!sheet) return [];
      const parsed = parseSheet(get(resolveTarget(rels.get(sheet.rid) ?? "")), shared);
      cache.set(name, parsed);
      return parsed;
    },
  };
}
