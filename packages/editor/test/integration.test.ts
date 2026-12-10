import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { planEdit, probe, render, validateOutput } from "../src";
import { makeRecipe } from "./helpers";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const font = ["C:/Windows/Fonts/arialbd.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"].find(existsSync);
const work = hasFfmpeg ? mkdtempSync(join(tmpdir(), "editor-it-")) : "";
// KEEP_RENDER=1 keeps the files so a person can look at the output
afterAll(() => {
  if (!work) return;
  if (process.env.KEEP_RENDER) console.log("render kept in", work);
  else rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!hasFfmpeg || !font)("render integration", () => {
  it("renders master and preview that pass validation", async () => {
    const clips: Record<string, { path: string; durationS: number; width: number; height: number; fps: number }> = {};
    for (const [id, freq] of [["a", 440], ["b", 660]] as const) {
      const path = join(work, `${id}.mp4`);
      const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=8",
        "-f", "lavfi", "-i", `sine=f=${freq}:d=8`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path]);
      expect(r.status, r.stderr?.toString()).toBe(0);
      clips[id] = { path, durationS: 8, width: 1920, height: 1080, fps: 30 };
    }
    const recipe = makeRecipe({
      captions: [
        { text: "WAIT FOR IT", atS: 1 }, { text: "it's 50%: wow", atS: 4 }, { text: "NO WAY", atS: 8 },
        { text: "BIG DROP NOW", atS: 12 }, { text: "a\\b, c; [d]", atS: 16 }, { text: "GG", atS: 20 },
      ],
    });
    const plan = planEdit(recipe, clips, { fontPath: font! }, { endCard: true, watermark: { text: "x", accountCode: "AB12CD" } });

    for (const [profile, w, h] of [["master", 1080, 1920], ["preview", 540, 960]] as const) {
      const out = join(work, `${profile}.mp4`);
      let max = 0;
      await render(plan, out, profile, { onProgress: (p) => (max = Math.max(max, p)) });
      expect(max).toBeGreaterThanOrEqual(0.95);
      const p = await probe(out);
      expect([p.width, p.height]).toEqual([w, h]);
      expect(Math.abs(p.durationS - plan.totalS)).toBeLessThanOrEqual(0.5);
      const v = await validateOutput(out);
      expect(v.problems).toEqual([]);
    }
  }, 55_000);
});
