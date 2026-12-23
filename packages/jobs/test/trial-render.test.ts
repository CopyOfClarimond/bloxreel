import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Look, Recipe } from "@bloxreel/shared";
import { makeMedia } from "../src/deps.real";

// A real render of a full talk video, the way the server makes a free one. Our render server has an old ffmpeg,
// so this also has to pass with the one of the test machine.
const dir = mkdtempSync(join(tmpdir(), "bloxreel-trial-")), at = (f: string) => join(dir, f);
const C = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
beforeAll(() => {
  ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=8", "-f", "lavfi", "-i", "sine=d=8", "-shortest", "-pix_fmt", "yuv420p", at("0.mp4"));
  ff("-f", "lavfi", "-i", "testsrc=s=640x360:r=30:d=1", "-pix_fmt", "yuv420p", at("1.mp4")); // shorter than its words
  ff("-f", "lavfi", "-i", "sine=f=300:d=24", at("v.mp3"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const recipe = (look: Look, n: number): Recipe => ({
  version: 2, format: "challenge", hookText: "you can get this", hookEvidence: [], videoType: "gameplay_highlight", story: { goal: "", obstacle: "", result: "" },
  style: "talk", look, cover: 0, lines: [], sfx: [], music: { trackId: "auto", energy: "mid" }, ending: { nameTag: "+1 Test" }, lengthS: n * 1.2, experimental: false, language: "en",
  shots: Array.from({ length: n }, (_, i) => ({ clipId: C[i % 5 === 4 ? 1 : 0]!, startS: i % 6, endS: (i % 6) + 1.2, speed: 1, frame: "fill" })),
  voice: Array.from({ length: n }, (_, i) => ({ text: i === n - 1 ? "it's called +1 Test!" : "you can't get 1/10,000: that's 100% luck", key: "luck", atS: i * 1.2, durS: 1.2, ...(i === 1 && { arrow: { x: 0.7, y: 0.4 } }) })),
  spoken: Array.from({ length: n }, (_, i) => ({ durS: 1.2, words: Array.from({ length: i === n - 1 ? 4 : 7 }, (_, w) => ({ from: w * 0.17, to: w * 0.17 + 0.15 })) })),
});

it.each([["punch", 20], ["reveal", 11], ["comic", 11]] as const)("renders a %s talk of %i lines with its voice", async (look, n) => {
  const media = makeMedia(), out = { previewOut: at(`${look}-p.mp4`), masterOut: at(`${look}-m.mp4`) };
  const r = await media.renderTrial({ recipe: recipe(look, n), clips: C.map((clipId, i) => ({ clipId, path: at(`${i}.mp4`) })), voicePath: at("v.mp3"), watermark: { text: "FREE PREVIEW", accountCode: "abc" }, ...out });
  expect(r.durationS).toBeGreaterThan(n * 1.2);
  expect(await media.validate(out.masterOut)).toMatchObject({ ok: true, problems: [] });
}, 240_000);
