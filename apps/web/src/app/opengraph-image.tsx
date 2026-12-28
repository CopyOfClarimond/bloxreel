import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { BRAND } from "@/lib/site";

export const alt = `${BRAND}: Your Roblox game, posted daily`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// The default font has one weight only; the repo already ships Montserrat Black for the videos.
// Read at module level so the picture is made once at build time.
const font = await readFile(join(process.cwd(), "../../assets/fonts/font.ttf"));

export default async function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", padding: 80, background: "#f3f9ff", color: "#0b2540" }}>
        <div style={{ display: "flex", padding: "20px 36px", fontSize: 64, color: "#0b2540", background: "#ffd23f", border: "8px solid #0b2540", borderRadius: 20, boxShadow: "14px 14px 0 #0b2540" }}>
          {BRAND}
        </div>
        <div style={{ display: "flex", marginTop: 64, fontSize: 92, lineHeight: 1.1, maxWidth: 960 }}>Your Roblox game, posted daily</div>
      </div>
    ),
    { ...size, fonts: [{ name: "Montserrat", data: font, weight: 900 }] },
  );
}
