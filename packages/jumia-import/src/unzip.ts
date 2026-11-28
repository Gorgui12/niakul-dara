/**
 * Lecteur ZIP minimal (nǸcessaire pour ouvrir un .xlsx) sans aucune dǸpendance.
 * Le gonflage utilise `DecompressionStream("deflate-raw")`, prǸsent dans les navigateurs rǸcents
 * et dans Node 18+. Aucune arǸtǸe d'erreur silencieuse : une archive illisible l��ve une erreur explicite.
 */
const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

async function inflateRaw(comp: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const outPromise = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(comp));
  await writer.close();
  return new Uint8Array(await outPromise);
}

export async function unzip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  let eocd = -1;
  const min = Math.max(0, data.length - 22 - 0xffff);
  for (let i = data.length - 22; i >= min; i--) {
    if (u32(data, i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Fichier Excel illisible : archive ZIP introuvable.");
  const count = u16(data, eocd + 10);
  const cdOffset = u32(data, eocd + 16);
  const dec = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (u32(data, p) !== SIG_CENTRAL) break;
    const method = u16(data, p + 10);
    const compSize = u32(data, p + 20);
    const nameLen = u16(data, p + 28);
    const extraLen = u16(data, p + 30);
    const commentLen = u16(data, p + 32);
    const localOffset = u32(data, p + 42);
    const name = dec.decode(data.subarray(p + 46, p + 46 + nameLen));
    const localNameLen = u16(data, localOffset + 26);
    const localExtraLen = u16(data, localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const comp = data.subarray(start, start + compSize);
    if (!name.endsWith("/")) files.set(name, method === 0 ? comp.slice() : await inflateRaw(comp));
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (files.size === 0) throw new Error("Fichier Excel illisible : aucune entrǸe dǸcompressǸe.");
  return files;
}
