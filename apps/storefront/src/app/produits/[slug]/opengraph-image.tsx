import { ImageResponse } from "next/og";
import { getProduct } from "@/lib/api";
import { fcfa } from "@/lib/seo";

export const runtime = "edge";
export const alt = "Produit ÑAKUL DARA";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const revalidate = 60;

/** Image sociale générée (aucune image distante) à partir des données réelles du produit. */
export default async function Image({ params }: { params: { slug: string } }) {
  const p = await getProduct(params.slug);
  const title = p?.title ?? "ÑAKUL DARA";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "linear-gradient(135deg,#2563eb,#1e40af)", color: "white", padding: 64 }}>
        <div style={{ fontSize: 36, fontWeight: 700 }}>ÑAKUL DARA</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 72, fontWeight: 800, lineHeight: 1.1 }}>{title.length > 60 ? `${title.slice(0, 57)}…` : title}</div>
          {p && <div style={{ fontSize: 44, marginTop: 24, opacity: 0.9 }}>{`${fcfa(p.priceMinor)} · ${p.store.name}`}</div>}
        </div>
      </div>
    ),
    size,
  );
}
