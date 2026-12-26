import { createHash, randomUUID } from "node:crypto";
import type { CloudinaryConfig } from "./images-config.js";

export interface UploadResult { url: string }

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 10_000;
const MAX_PIXELS = 40_000_000;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const DATA_URL = /^data:(image\/[a-z.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/;

function pngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegDimensions(buf: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 3 < buf.length) {
    if (buf[i] !== 0xff) return null;
    while (buf[i] === 0xff) i++;
    if (i + 1 >= buf.length) return null;
    const marker = buf[i++]!;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 2 > buf.length) return null;
    const len = buf.readUInt16BE(i);
    if (len < 2 || i + len > buf.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return len < 7 ? null : { height: buf.readUInt16BE(i + 3), width: buf.readUInt16BE(i + 5) };
    }
    i += len;
  }
  return null;
}

function webpDimensions(buf: Buffer): { width: number; height: number } | null {
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    if (buf.length < 30 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (buf.length < 25 || buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    if (buf.length < 30) return null;
    return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
  }
  return null;
}

function sniff(buf: Buffer): { mime: string; width: number; height: number } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    const d = jpegDimensions(buf);
    return d ? { mime: "image/jpeg", ...d } : null;
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const d = pngDimensions(buf);
    return d ? { mime: "image/png", ...d } : null;
  }
  if (buf.length >= 16 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const d = webpDimensions(buf);
    return d ? { mime: "image/webp", ...d } : null;
  }
  return null;
}

export function decodeDataImage(input: unknown): { buffer: Buffer; mime: string } | { error: string } {
  const raw = typeof input === "string" ? input : "";
  const m = DATA_URL.exec(raw.trim());
  if (!m) return { error: "Image invalide (attendu: data URL base64)" };
  const declared = m[1]!.toLowerCase();
  const b64 = m[2]!;
  if (b64.length % 4 !== 0) return { error: "Image invalide" };
  const buffer = Buffer.from(b64, "base64");
  if (buffer.toString("base64") !== b64) return { error: "Image invalide" };
  if (!buffer.length || buffer.length > MAX_BYTES) return { error: "Image trop volumineuse (5 Mo max)" };
  const parsed = sniff(buffer);
  if (!parsed || !ALLOWED.has(parsed.mime)) return { error: "Format non supporté ou image corrompue (JPEG, PNG ou WebP)" };
  if (parsed.width <= 0 || parsed.height <= 0 || parsed.width > MAX_DIMENSION || parsed.height > MAX_DIMENSION || parsed.width * parsed.height > MAX_PIXELS) {
    return { error: "Dimensions d'image trop grandes (10000 px max, 40 Mpx max)" };
  }
  if (declared !== parsed.mime && !(declared === "image/jpg" && parsed.mime === "image/jpeg")) return { error: "Format d'image incohérent" };
  return { buffer, mime: parsed.mime };
}

export function extractCloudinaryPublicId(cfg: CloudinaryConfig, url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com" || u.username || u.password || u.port || !url.startsWith("https://res.cloudinary.com/")) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts[0] !== cfg.cloudName || parts[1] !== "image" || parts[2] !== "upload" || parts.length < 4) return null;
  const asset = parts.pop()!.replace(/\.[a-zA-Z0-9]+$/, "");
  const folders = parts.slice(3).filter((p) => !/^v\d+$/.test(p) && !p.includes(","));
  const publicId = [...folders, asset].filter(Boolean).join("/");
  return /^[a-zA-Z0-9_./-]+$/.test(publicId) ? publicId : null;
}

export async function uploadProductImage(cfg: CloudinaryConfig, productId: string, data: { buffer: Buffer; mime: string }): Promise<UploadResult | { error: string }> {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `${cfg.folder.replace(/\/+$/,"")}/${productId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const publicId = randomUUID();
  const toSign = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${cfg.apiSecret}`;
  const signature = createHash("sha1").update(toSign).digest("hex");
  const form = new FormData();
  const bytes = new Uint8Array(data.buffer);
  form.append("file", new Blob([bytes], { type: data.mime }), `upload.${data.mime === "image/png" ? "png" : data.mime === "image/webp" ? "webp" : "jpg"}`);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("signature", signature);
  form.append("folder", folder);
  form.append("public_id", publicId);
  let res: Response;
  try {
    res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`, { method: "POST", body: form });
  } catch {
    return { error: "Téléversement impossible (réseau)" };
  }
  const body = await res.json().catch(() => null) as { secure_url?: string; error?: { message?: string } } | null;
  if (!res.ok || !body?.secure_url) return { error: "Téléversement refusé" };
  const url = String(body.secure_url);
  if (!url.startsWith(`https://res.cloudinary.com/${encodeURIComponent(cfg.cloudName)}/image/upload/`)) return { error: "Réponse de stockage invalide" };
  return { url };
}

export async function deleteProductImage(cfg: CloudinaryConfig, url: string): Promise<boolean> {
  const publicId = extractCloudinaryPublicId(cfg, url);
  if (!publicId) return false;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash("sha1").update(`public_id=${publicId}&timestamp=${timestamp}${cfg.apiSecret}`).digest("hex");
  const form = new FormData();
  form.append("api_key", cfg.apiKey);
  form.append("public_id", publicId);
  form.append("timestamp", String(timestamp));
  form.append("signature", signature);
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/destroy`, { method: "POST", body: form });
    return res.ok;
  } catch {
    return false;
  }
}
