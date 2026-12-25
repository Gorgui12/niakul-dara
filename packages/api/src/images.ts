import { createHash, randomUUID } from "node:crypto";
import type { CloudinaryConfig } from "./images-config.js";

export interface UploadResult { url: string }

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return "image/webp";
  return null;
}

export function decodeDataImage(input: unknown): { buffer: Buffer; mime: string } | { error: string } {
  const raw = typeof input === "string" ? input : "";
  const m = /^data:(image\/[a-z.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(raw.trim());
  if (!m) return { error: "Image invalide (attendu: data URL base64)" };
  const declared = m[1]!.toLowerCase();
  let buffer: Buffer;
  try { buffer = Buffer.from(m[2]!.replace(/\s+/g, ""), "base64"); } catch { return { error: "Image invalide" }; }
  if (!buffer.length || buffer.length > MAX_BYTES) return { error: "Image trop volumineuse (5 Mo max)" };
  const sniffed = sniffMime(buffer);
  if (!sniffed || !ALLOWED.has(sniffed)) return { error: "Format non supporté (JPEG, PNG ou WebP)" };
  if (declared !== sniffed && !(declared === "image/jpg" && sniffed === "image/jpeg")) return { error: "Format d'image incohérent" };
  return { buffer, mime: sniffed };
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
  if (!url.startsWith("https://res.cloudinary.com/")) return { error: "Réponse de stockage invalide" };
  return { url };
}

export async function deleteProductImage(_cfg: CloudinaryConfig, _url: string): Promise<void> {
  // Suppression distante optionnelle (nécessite signature + public_id). On retire la référence côté plateforme.
  return;
}
