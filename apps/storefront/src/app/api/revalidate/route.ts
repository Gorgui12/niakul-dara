import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";

/**
 * Webhook INTERNE appelé par l'API quand le catalogue change (produit, boutique, stock). Protégé par secret partagé
 * (comparaison à temps constant). Invalide les données taguées « catalog » et le sitemap.
 */
export async function POST(req: Request) {
  const secret = process.env["REVALIDATE_SECRET"] ?? "";
  const given = req.headers.get("x-revalidate-secret") ?? "";
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  if (secret.length < 16 || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  revalidateTag("catalog");
  revalidatePath("/sitemap.xml");
  return NextResponse.json({ revalidated: true });
}
