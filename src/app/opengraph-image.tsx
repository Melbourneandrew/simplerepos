import { ImageResponse } from "next/og";
export const alt = "Simple Repos — minimal Git hosting";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export default function SocialImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 80,
        background: "#101112",
        color: "#e6e6e3",
      }}
    >
      <div style={{ fontSize: 84, fontWeight: 700 }}>Simple Repos</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ fontSize: 36 }}>A small home for Git repositories.</div>
        <div style={{ fontSize: 28, color: "#94979c" }}>simplrepos.com</div>
      </div>
    </div>,
    size,
  );
}
