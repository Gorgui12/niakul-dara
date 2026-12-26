const TRANSFORMATION_KEYS = new Set(["a", "b", "c", "dpr", "e", "f", "g", "h", "o", "q", "r", "t", "w", "x", "y", "z", "fl", "l", "u"]);

function isTransformation(segment: string): boolean {
  if (segment.includes(",")) return true;
  const i = segment.indexOf("_");
  return i > 0 && TRANSFORMATION_KEYS.has(segment.slice(0, i));
}

export function cloudinaryTransformedUrl(url: string, transformation: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com" || u.username || u.password || u.port || !url.startsWith("https://res.cloudinary.com/")) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts[1] !== "image" || parts[2] !== "upload" || parts.length < 4) return null;
  const asset = parts.pop()!;
  const segments = parts.slice(3).filter((p) => !isTransformation(p));
  u.pathname = `/${[parts[0], "image", "upload", transformation, ...segments, asset].join("/")}`;
  u.search = "";
  u.hash = "";
  return u.toString();
}

export function cloudinaryDisplayUrl(url: string, width = 1200): string | null {
  return cloudinaryTransformedUrl(url, `f_auto,q_auto,w_${Math.max(1, Math.min(4000, Math.round(width)))}`);
}

export function cloudinaryOgImageUrl(url: string): string | null {
  return cloudinaryTransformedUrl(url, "c_fill,g_auto,w_1200,h_630,q_auto,f_jpg");
}
