import { ImageResponse } from "next/og";

export const alt = "Koboko Entertainment Awards — Your Talent. Your Stage. Your Recognition.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "72px 86px", color: "#f5f3ef", background: "linear-gradient(135deg, #090707 0%, #40160f 68%, #e5091b 100%)", fontFamily: "Arial, Helvetica, sans-serif" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, color: "#e9af51", fontSize: 24, fontWeight: 800, letterSpacing: 5 }}>KEA <span style={{ color: "#f5f3ef", letterSpacing: 2 }}>KOBOKO ENTERTAINMENT AWARDS</span></div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 70, fontWeight: 800, lineHeight: 1.05 }}><span>Your Talent.</span><span>Your Stage.</span><span>Your Recognition.</span></div>
        <div style={{ width: 170, height: 8, borderRadius: 8, background: "#e9af51" }} />
      </div>
      <div style={{ fontSize: 24, color: "#f5f3ef" }}>Koboko Entertainment Awards</div>
    </div>,
    { ...size },
  );
}
