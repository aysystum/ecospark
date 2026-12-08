import { ImageResponse } from "next/og";

export const alt = "EcoSpark — every good act grows something";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** OG card generated at request time (§9.3). */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          color: "#eaf6ef",
          background:
            "radial-gradient(60% 70% at 78% 45%, rgba(70,240,160,0.22), transparent 70%), radial-gradient(40% 40% at 10% 100%, rgba(184,245,106,0.10), transparent 70%), #030605",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 700 }}>
          <svg width="56" height="56" viewBox="0 0 32 32">
            <path d="M6.5 27.5C5 18 9.5 8.5 22.5 6.2c.9 11.8-5.2 20.6-16 21.3Z" fill="#46f0a0" />
            <path d="M25 2.5l1.1 3.4 3.4 1.1-3.4 1.1L25 11.5l-1.1-3.4L20.5 7l3.4-1.1L25 2.5Z" fill="#ffcb5c" />
          </svg>
          EcoSpark
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 92, fontWeight: 700, letterSpacing: -3, lineHeight: 1 }}>Every good act</div>
          <div style={{ fontSize: 92, fontWeight: 700, letterSpacing: -3, lineHeight: 1.05, color: "#46f0a0" }}>grows something.</div>
          <div style={{ marginTop: 28, fontSize: 30, color: "#a8bdb2" }}>Verified climate action → Spark → status. No deposits, ever.</div>
        </div>
      </div>
    ),
    size,
  );
}
