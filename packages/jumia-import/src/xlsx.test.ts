import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { readXlsx } from "./xlsx.js";

class Buf {
  bytes: number[] = [];
  u16(n: number): this { this.bytes.push(n & 0xff, (n >>> 8) & 0xff); return this; }
  u32(n: number): this { this.bytes.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff); return this; }
  raw(u: Uint8Array): this { for (const b of u) this.bytes.push(b); return this; }
}

/** Construit une archive ZIP ; chaque entrée est « stored » ou « deflate » (méthode 8). */
function makeZip(entries: Array<[string, string, ("stored" | "deflate")?]>): Uint8Array {
  const enc = new TextEncoder();
  const local = new Buf();
  const central = new Buf();
  let offset = 0;
  for (const [name, content, mode] of entries) {
    const nameBytes = enc.encode(name);
    const rawBytes = enc.encode(content);
    const method = mode === "deflate" ? 8 : 0;
    const dataBytes = method === 8 ? deflateRawSync(rawBytes) : rawBytes;
    central.u32(0x02014b50).u16(20).u16(20).u16(0).u16(method).u16(0).u16(0).u32(0);
    central.u32(dataBytes.length).u32(rawBytes.length).u16(nameBytes.length).u16(0).u16(0).u16(0).u16(0).u32(0).u32(offset);
    central.raw(nameBytes);
    local.u32(0x04034b50).u16(20).u16(0).u16(method).u16(0).u16(0).u32(0);
    local.u32(dataBytes.length).u32(rawBytes.length).u16(nameBytes.length).u16(0);
    local.raw(nameBytes).raw(dataBytes);
    offset += 30 + nameBytes.length + dataBytes.length;
  }
  const eocd = new Buf();
  eocd.u32(0x06054b50).u16(0).u16(0).u16(entries.length).u16(entries.length);
  eocd.u32(central.bytes.length).u32(local.bytes.length).u16(0);
  return new Uint8Array([...local.bytes, ...central.bytes, ...eocd.bytes]);
}

const WORKBOOK = `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Upload Template" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const RELS = `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
const SHARED = `<?xml version="1.0"?><sst count="4" uniqueCount="4"><si><t>Name_FR</t></si><si><t>SellerSKU</t></si><si><t>HP Pavilion</t></si><si><t>A &amp; B</t></si></sst>`;
const SHEET = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="inlineStr"><is><t>SKU-1</t></is></c></row><row r="3"><c r="A3" t="s"><v>3</v></c></row></sheetData></worksheet>`;

describe("readXlsx", () => {
  const zip = makeZip([
    ["[Content_Types].xml", "<Types/>"],
    ["xl/workbook.xml", WORKBOOK],
    ["xl/_rels/workbook.xml.rels", RELS],
    ["xl/sharedStrings.xml", SHARED],
    ["xl/worksheets/sheet1.xml", SHEET],
  ]);

  it("liste les feuilles et résout les chaînes partagées", async () => {
    const wb = await readXlsx(zip);
    expect(wb.names).toEqual(["Upload Template"]);
    expect(wb.rows("Upload Template")).toEqual([
      ["Name_FR", "SellerSKU"],
      ["HP Pavilion", "SKU-1"],
      ["A & B"],
    ]);
  });

  it("renvoie un tableau vide pour une feuille inconnue", async () => {
    const wb = await readXlsx(zip);
    expect(wb.rows("Inexistante")).toEqual([]);
  });

  it("décompresse les entrées deflate (méthode 8)", async () => {
    const deflated = makeZip([
      ["xl/workbook.xml", WORKBOOK, "deflate"],
      ["xl/_rels/workbook.xml.rels", RELS, "deflate"],
      ["xl/sharedStrings.xml", SHARED, "deflate"],
      ["xl/worksheets/sheet1.xml", SHEET, "deflate"],
    ]);
    const wb = await readXlsx(deflated);
    expect(wb.rows("Upload Template")).toEqual([
      ["Name_FR", "SellerSKU"],
      ["HP Pavilion", "SKU-1"],
      ["A & B"],
    ]);
  });
});
