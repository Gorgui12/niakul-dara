import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "ÑAKUL DARA — La marketplace multi-vendeurs de la région de Dakar";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "linear-gradient(135deg,#2563eb,#1e40af)", color: "white", padding: 64 }}>
        <div style={{ fontSize: 32, fontWeight: 700 }}>ÑAKUL DARA</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 68, fontWeight: 800, lineHeight: 1.1 }}>La marketplace multi-vendeurs de la région de Dakar</div>
          <div style={{ fontSize: 34, marginTop: 28, opacity: 0.9 }}>Téléphones, mode, maison et plus — livraison à Dakar</div>
        </div>
      </div>
    ),
    size,
  );
}
