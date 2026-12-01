import { ImageResponse } from "next/og";

export const alt = "AI Skills: your agent gets the right skill for each task";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 90, background: "#ffffff", color: "#12161c" }}>
        <div style={{ fontSize: 32, color: "#1d3fd6", letterSpacing: 6 }}>AI SKILLS</div>
        <div style={{ fontSize: 82, lineHeight: 1.1, marginTop: 30 }}>Your agent gets the right skill for each task</div>
        <div style={{ fontSize: 30, color: "#4b5563", marginTop: 36 }}>Claude Code · Codex · OpenCode · Gemini CLI</div>
      </div>
    ),
    size,
  );
}
