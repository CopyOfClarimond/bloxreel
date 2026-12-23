import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { sayable, speakAll, type Engine } from "../src";

it("writes odds and signs the way they are said, and drops emoji", () => {
  expect(sayable("1/10,000 💀 +1 Stone Skipping")).toBe("1 in 10000 plus 1 Stone Skipping");
});

it.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("keeps a talk in one file and gives every word on screen its seconds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  const engine: Engine = async ({ out, tight, lines }) => {
    expect(tight).toBe(true);
    expect(lines).toEqual(["1 in 1000 is", "gold"]);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)':s=24000:d=1.2", out]);
    return [{ from: 0, to: 0.8, words: [[0, 0.1], [0.1, 0.2], [0.2, 0.6], [0.6, 0.8]] }, { from: 0.8, to: 1.2, words: [[0.85, 1.2]] }];
  };
  const [a, b] = await speakAll({ style: "talk", look: "reveal", voice: [{ text: "1/1,000 is", durS: 1 }, { text: "gold", durS: 1 }] }, dir, engine);
  expect(a!.path).toBe(b!.path);
  expect(a!.words).toHaveLength(2);
  expect(a!.words![0]!.to / a!.durS).toBeCloseTo(0.75, 1);
  expect(b!.words![0]!.from).toBeLessThan(0.1);
  rmSync(dir, { recursive: true, force: true });
}, 30_000);

it.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("cuts one take into its lines, hurries a long one a little, and refuses an impossible one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  // Two tones of 2 s with 1 s of silence between.
  const engine: Engine = async ({ out }) => {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)*(lt(t,2)+between(t,3,5))':s=24000:d=5.5", out]);
    return [{ from: 0, to: 2.5 }, { from: 2.5, to: 5.5 }];
  };
  const run = (a: number, b: number) => speakAll({ style: "skit", voice: [{ text: "one", durS: a }, { text: "two", durS: b }] }, dir, engine);
  const [one, two] = await run(3, 1.85);
  expect(one!.durS).toBeCloseTo(2, 0);
  expect(one!.durS).toBeLessThan(2.2);
  expect(two!.durS).toBeLessThanOrEqual(1.85);
  await expect(run(3, 1)).rejects.toThrow(/only 1\.0 s/);
  rmSync(dir, { recursive: true, force: true });
}, 30_000);
