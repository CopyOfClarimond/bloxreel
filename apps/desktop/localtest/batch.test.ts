import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseWeek, runWeek } from "./batch";
import { pickTurn, runCost } from "./claude-cli";

const renders = vi.hoisted(() => ({ n: 0, seen: undefined as undefined | ((plan: { segments: { path: string; hasAudio: boolean }[] }) => void) }));
vi.mock("@bloxreel/editor", async (original) => {
  const real = await original<typeof import("@bloxreel/editor")>();
  return { ...real, render: (...a: Parameters<typeof real.render>) => (renders.n++, renders.seen?.(a[0]), real.render(...a)) };
});

const root = fileURLToPath(new URL("../../../", import.meta.url));
const game = { name: "Sushi Game", genre: "tycoon", description: "Make sushi", mechanics: [], currencies: [], rarityWords: [] };
const week = (dir: string) => ({
  batch: "test-week", game, footageDir: dir,
  videos: ["first", "second"].map((id) => ({ id, music: "funny-1", sources: [{ file: "x.mp4", cropTop: 0.1 }] })),
});

const bad = (step: string) => [{ atS: 0, what: "first picture is empty", fix: "start on the roll", blocking: true, step }];
type Ask = "watch" | "story" | "critic" | "captions" | "judge";

function fake(judge: () => object[] = () => []) {
  const stories: string[] = [];
  const asks: Ask[] = [];
  let watches = 0;
  const premises = ["This roll fights back", "Knife meets big roll", "The roll will not quit", "A slow knife day"];
  const create = async (p: any) => {
    const has = p.output_config.format.schema.properties;
    const asked = JSON.stringify(p.messages);
    let out: unknown;
    asks.push(has.events ? "watch" : has.noStory ? "story" : has.rejects ? "critic" : has.youtubeTitle ? "captions" : "judge");
    if (has.events) watches++;
    if (has.events) out = { events: [{ atS: 10, kind: "action", strength: 0.8, text: "cuts the roll" }] };
    else if (has.noStory) {
      const shot = (moment: string) => ({ moment, startS: 0, endS: 2, speed: 1, frame: "fill", focusX: 0.5, focusY: 0.5, zoom: 1, freezeEndS: 0 });
      const line = (text: string, atS: number, role: string) => ({ text, atS, durS: 2, role, evidence: ["p1"] });
      stories.push(asked);
      out = {
        noStory: false, missing: "", format: "progression", story: { goal: "cut", obstacle: "slow", result: "done" },
        premise: { text: premises[stories.length - 1], evidence: ["m1.f1"] },
        shots: ["m1", "m2", "m3", "m4", "m5", "m1", "m2"].map(shot),
        lines: [line("This roll looks huge.", 2.5, "goal"), line("So he starts cutting.", 5, "attempt"), line("The knife is slow.", 7.3, "obstacle"), line("Cut clean through.", 11.2, "result")],
        resultAtS: 11, dipAtS: 10, sfx: [{ atS: 11, id: "hit" }], energy: "mid", otherPremises: [], counters: [],
      };
    } else if (has.rejects) out = { rejects: [], retell: "ok", swipeSecond: -1, bestPremise: "", deleteLine: "", pass: true };
    else if (has.youtubeTitle) out = { youtubeTitle: "Roll", youtubeDescription: "A roll.", tiktokCaption: "A roll.", instagramCaption: "A roll.", hashtags: ["sushi"] };
    else out = { problems: judge() };
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(out) }], usage: { input_tokens: 10, output_tokens: 10 } };
  };
  return { client: { messages: { create } }, stories, asks, count: (a: Ask) => asks.filter((x) => x === a).length, watches: () => watches };
}

it("parseWeek rejects duplicate ids and unknown music", () => {
  const w = week("d");
  expect(parseWeek(JSON.stringify(w)).videos).toHaveLength(2);
  expect(parseWeek(JSON.stringify({ ...w, gameMusic: true, ownerNotes: ["Good hook"] })).ownerNotes).toEqual(["Good hook"]);
  expect(() => parseWeek(JSON.stringify({ ...w, videos: [w.videos[0], w.videos[0]] }))).toThrow(/same id/);
  expect(() => parseWeek(JSON.stringify({ ...w, videos: [{ ...w.videos[0], music: "nope" }] }))).toThrow(/manifest/);
});

it("a rewrite resumes its session and pays only the difference", () => {
  const prev = { session: "s", turns: 1, usd: 0.1 };
  expect(pickTurn(undefined, 1)).toBeUndefined();
  expect(pickTurn(prev, 3)).toBe(prev);
  expect(pickTurn(prev, 1)).toBeUndefined();
  expect(pickTurn(prev, 5)).toBeUndefined();
  expect(runCost(0.13, prev.usd)).toBeCloseTo(0.03);
  expect(runCost(0.08)).toBe(0.08);
  expect(runCost(undefined, 0.1)).toBeUndefined();
});

describe.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("runWeek", () => {
  const tmp = mkdtempSync(join(tmpdir(), "bloxreel-batch-"));
  beforeAll(() => {
    process.env.BLOXREEL_COSTS = join(tmp, "costs.jsonl");
    const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=20", "-f", "lavfi", "-i", "sine=d=20", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", join(tmp, "x.mp4")]);
    expect(r.status).toBe(0);
  }, 60_000);
  afterAll(() => { delete process.env.BLOXREEL_COSTS; rmSync(tmp, { recursive: true, force: true }); });
  /** The file name ends with what the video cost. */
  const made = (out: string, name: string) => readdirSync(join(out, "test-week")).find((f) => f.startsWith(`${name} $`) && /\$\d+\.\d\d\.mp4$/.test(f));
  const run = (outDir: string, f: ReturnType<typeof fake>, extra = {}) => runWeek({ week: week(tmp), root, outDir, client: f.client, log: () => {}, ...extra });

  it("makes one, then the rest, without touching the first", async () => {
    const out = join(tmp, "a"), f = fake();
    expect(await run(out, f, { count: 1 })).toEqual({ failed: [], look: [] });
    const first = join(out, "test-week", made(out, "01-first")!), before = statSync(first).mtimeMs;
    expect(!!made(out, "02-second")).toBe(false);
    expect(await run(out, f)).toEqual({ failed: [], look: [] });
    expect(statSync(first).mtimeMs).toBe(before);
    expect(existsSync(join(out, "test-week", "02-second.txt"))).toBe(true);
    expect(existsSync(join(out, "test-week", "work", "first"))).toBe(false);
  }, 600_000);

  it("uses the event log beside the footage instead of watching, and tells the writer the brief", async () => {
    const out = join(tmp, "c"), f = fake(), w = week(tmp), side = join(tmp, "x.events.json");
    const ev = (atS: number, text: string) => ({ atS, kind: "rarity_popup", strength: 1, text });
    writeFileSync(side, JSON.stringify({ events: [ev(1, "too early"), ev(13, "golden roll; very rare")] }));
    const videos = [{ ...w.videos[0]!, brief: "Show the golden roll", sources: [{ file: "x.mp4", fromS: 3 }, { file: "x.mp4" }] }];
    try {
      expect(await runWeek({ week: { ...w, videos }, root, outDir: out, client: f.client, log: () => {} })).toEqual({ failed: [], look: [] });
      expect(f.watches()).toBe(0);
      expect(f.stories[0]).toContain("Show the golden roll");
      const state = JSON.parse(readFileSync(join(out, "test-week", "batch.json"), "utf8"));
      expect(state.videos.first.watched.clips).toEqual([[ev(10, "golden roll, very rare")], [ev(1, "too early"), ev(13, "golden roll, very rare")]]);
      writeFileSync(side, "{");
      expect(await runWeek({ week: { ...w, videos }, root, outDir: out, client: f.client, redo: "first", log: () => {} })).toEqual({ failed: ["first"], look: [] });
    } finally {
      rmSync(side);
    }
  }, 600_000);

  const stateOf = (out: string) => JSON.parse(readFileSync(join(out, "test-week", "batch.json"), "utf8")).videos;
  const steps = (out: string) => stateOf(out).first.attemptCosts.map((a: { step: string }) => a.step);

  it("retries the story in the same thread, then keeps the video for a look and skips it next run", async () => {
    const out = join(tmp, "b");
    let n = 0;
    const f = fake(() => (++n > 2 ? [] : bad("story")));
    expect(await run(out, f)).toEqual({ failed: [], look: ["first"] });
    expect(f.stories[1]).toContain("first picture is empty -> start on the roll");
    expect(JSON.parse(f.stories[1]!)).toHaveLength(3);
    expect(steps(out)).toEqual(["full", "story"]);
    expect(!!made(out, "01-first.needs-a-look")).toBe(true);
    expect(existsSync(join(out, "test-week", "01-first.needs-a-look.txt"))).toBe(true);
    expect(!!made(out, "02-second")).toBe(true);
    const asked = f.asks.length;
    expect(await run(out, f)).toEqual({ failed: [], look: [] });
    expect(f.asks).toHaveLength(asked);
  }, 600_000);

  it("stops at $0.25: no second attempt, the next video is still made, a redo is refused", async () => {
    const out = join(tmp, "d");
    let n = 0;
    const f = fake(() => (++n > 1 ? [] : bad("story")));
    const client = (onRun: (r: { session: string; model: string; usd: number }) => void) => ({
      messages: { create: async (p: any) => {
        const r = await f.client.messages.create(p);
        onRun({ session: "none", model: p.model, usd: f.asks.at(-1) === "story" ? 0.15 : 0.01 });
        return r;
      } },
    });
    expect(await run(out, f, { client })).toEqual({ failed: [], look: ["first"] });
    expect(f.count("story")).toBe(2);
    expect(stateOf(out).first.error).toMatch(/stopped at the \$0\.25 limit, spent \$0\.19/);
    expect(!!made(out, "02-second")).toBe(true);
    await expect(run(out, f, { client, redo: "first" })).rejects.toThrow(/cannot be redone/);
    // Only the owner's own redo gets a fresh $0.25, and it says so.
    const said: string[] = [];
    await run(out, f, { client, redo: "first", ownerRedo: true, log: (m: string) => said.push(m) });
    expect(said.join("\n")).toMatch(/OWNER REDO of first[\s\S]*\(owner redo\)/);
  }, 600_000);

  it("rewrites only the captions when only they are wrong, and never retries a footage problem", async () => {
    const out = join(tmp, "e");
    let n = 0;
    const f = fake(() => (++n === 1 ? bad("captions") : []));
    renders.n = 0;
    expect(await run(out, f, { count: 1 })).toEqual({ failed: [], look: [] });
    expect([f.count("story"), f.count("captions"), f.count("judge"), renders.n]).toEqual([1, 2, 2, 1]);
    expect(steps(out)).toEqual(["full", "captions"]);
    const g = fake(() => bad("footage"));
    expect(await run(join(tmp, "f"), g, { count: 1 })).toEqual({ failed: [], look: ["first"] });
    expect([g.count("story"), g.count("judge")]).toEqual([1, 1]);
  }, 600_000);

  it("does not pay for the story again after a stopped run", async () => {
    const out = join(tmp, "g"), f = fake();
    const client = { messages: { create: async (p: any) => {
      if (p.output_config.format.schema.properties.youtubeTitle) throw new Error("You've hit your limit");
      return f.client.messages.create(p);
    } } };
    await expect(run(out, f, { count: 1, client })).rejects.toThrow(/reached its limit/);
    const g = fake();
    expect(await run(out, g, { count: 1 })).toEqual({ failed: [], look: [] });
    expect([g.count("watch"), g.count("story")]).toEqual([0, 0]);
    expect(stateOf(out).first.draft).toBeUndefined();
  }, 600_000);

  it("leaves out recorded sound that has the game's music in it, and uses the clean effects file instead", async () => {
    const f = fake(), loud = (file: string) => Number(/max_volume: (-?[\d.]+|-inf)/.exec(spawnSync("ffmpeg", ["-i", file, "-af", "volumedetect", "-f", "null", "-"]).stderr.toString())?.[1] ?? -99);
    const clip = async (batch: string) => {
      const seen: string[] = [];
      renders.seen = (plan) => { seen.push(...plan.segments.map((x) => (x.hasAudio ? `sound ${loud(x.path) > -60}` : "none"))); throw new Error("seen enough"); };
      try { await run(tmp, f, { count: 1, week: { ...week(tmp), batch, gameMusic: true } }); } finally { renders.seen = undefined; }
      return [...new Set(seen)];
    };
    expect(await clip("music-week")).toEqual(["none"]);
    spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=d=60", join(tmp, "x.sounds.wav")]);
    try { expect(await clip("clean-week")).toEqual(["sound true"]); } finally { rmSync(join(tmp, "x.sounds.wav")); }
  }, 600_000);
  it("cuts a video again from its saved recipe without asking Claude", async () => {
    const out = mkdtempSync(join(tmpdir(), "weekly-"));
    try {
      await run(out, fake(() => bad("footage")), { count: 1 });
      const f = fake();
      await run(out, f, { rerender: "first" });
      const s = JSON.parse(readFileSync(join(out, "test-week", "batch.json"), "utf8")).videos.first;
      expect(f.asks).toEqual([]);
      expect([s.status, s.byHand, existsSync(s.file), !!made(out, "01-first.needs-a-look")]).toEqual(["done", true, true, false]);
      await expect(run(out, f, { rerender: "second" })).rejects.toThrow(/no saved recipe/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 120_000);

  it("loads a state file from before the cost stop", async () => {
    const out = join(tmp, "h");
    mkdirSync(join(out, "test-week"), { recursive: true });
    writeFileSync(join(out, "test-week", "batch.json"), JSON.stringify({ videos: { first: { status: "done", usd: 0.1, file: "x" }, second: { status: "failed", usd: 0.01 } } }));
    const lines: string[] = [];
    expect(await run(out, fake(), { log: (m: string) => lines.push(m) })).toEqual({ failed: [], look: [] });
    expect(lines.join("\n")).toContain("Per finished video, failed attempts and unfinished videos included: $0.0550");
  }, 600_000);
});
