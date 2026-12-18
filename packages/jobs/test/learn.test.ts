import { describe, expect, it } from "vitest";
import { studyLessons } from "@bloxreel/brain";
import type { Metrics } from "@bloxreel/platforms";
import { applyStats, applyStudy, buildRows, confidenceCap, contrasts, digest, findDrops, statsLessons, studyGames, timeline, type LearnDeps, type LessonRow, type StudyPost } from "../src/logic/learn";

const T0 = Date.parse("2026-12-14T18:00:00Z");
const DAY = 86_400_000;
const recipe = (o: object = {}) => ({
  version: 2, format: "challenge", hookText: "This bridge hates heavy players", lengthS: 20,
  shots: [{ startS: 0, endS: 6 }, { startS: 2, endS: 6, speed: 2 }, { startS: 0, endS: 8 }, { startS: 0, endS: 3, freezeEndS: 1 }],
  lines: [
    { text: "He must cross", atS: 2, durS: 2, role: "goal" },
    { text: "So he tries running", atS: 6, durS: 2.5, role: "attempt" },
    { text: "He made it", atS: 17, durS: 2, role: "result" },
  ],
  music: { energy: "high" }, ...o,
});
/** Falls 2 points a second; `cliff` points are lost between second 6 and 8. */
const curve = (cliff = 0) => Array.from({ length: 21 }, (_, s) => ({ s, pct: 100 - 2 * s - (s >= 8 ? cliff : s === 7 ? cliff / 2 : 0) }));
const post = (i: number, o: Partial<StudyPost> = {}, m: Partial<Metrics> = {}): StudyPost => ({
  id: `post${i}`, videoId: `v${i}`, platform: "tiktok", channel: "s1", slotAt: T0 - (40 - i) * DAY, recipe: recipe(), durationS: 20, openingSignals: [],
  stats: [{ checkpoint: "7d", metrics: { views: 1000, likes: 1, comments: 0, avgViewPct: 50, ...m } }], ...o,
});
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("timeline", () => {
  it("v2 uses the recipe's speed and freeze; v1 the old editor's rules", () => {
    expect(timeline(recipe()).shots.map((s) => [s.startS, s.endS])).toEqual([[0, 6], [6, 8], [8, 16], [16, 20]]);
    const v1 = timeline({ version: 1, hookText: "POV", lengthS: 15, shots: [{ startS: 5, endS: 9 }, { startS: 0, endS: 6 }, { startS: 0, endS: 8 }], captions: [{ text: "WAIT", atS: 4 }] });
    expect(v1.shots.map((s) => [s.startS, s.endS])).toEqual([[0, 4], [4, 8], [8, 15]]);
    expect(v1.lines.map((l) => l.role)).toEqual(["hook", "caption", "end card"]);
    expect(timeline(null)).toEqual({ shots: [], lines: [] });
  });
});

describe("drops", () => {
  it("names the line and shot at the steepest unusual loss", () => {
    const [d, ...rest] = findDrops(curve(16), 1000, recipe(), [curve(), curve(), curve()]);
    expect(d).toMatchObject({ fromS: 6, toS: 8, lostPct: 23, usualPct: 5, cause: 'the "attempt" line' });
    expect(d!.onScreen).toBe("line 2 'So he tries running' (attempt), shot 2, 2x speed");
    expect(rest).toEqual([]);
  });
  it("ignores a loss every video has, noise on few views, and the start without a baseline", () => {
    expect(findDrops(curve(16), 1000, recipe(), [curve(16), curve(16), curve(16)])).toEqual([]);
    expect(findDrops(curve(4), 100, recipe(), [curve(), curve(), curve()])).toEqual([]);
    const early = [{ s: 0, pct: 100 }, { s: 2, pct: 50 }, { s: 20, pct: 48 }];
    expect(findDrops(early, 1000, recipe(), [])).toEqual([]);
  });
});

describe("rows", () => {
  it("compares inside one channel and checkpoint, skips young and tiny posts, keeps an earlier curve", () => {
    const rows = buildRows([
      post(0), post(1), post(2, {}, { views: 2000, avgViewPct: 100 }),
      post(3, { channel: "yt", platform: "youtube" }, { views: 9_000_000 }),
      post(4, {}, { views: 99 }),
      post(5, { stats: [{ checkpoint: "24h", metrics: { views: 5000, likes: 0, comments: 0 } }] }),
      post(6, { stats: [{ checkpoint: "72h", metrics: { views: 500, likes: 0, comments: 0, retention: curve() } }, { checkpoint: "7d", metrics: { views: 1000, likes: 0, comments: 0, avgViewDurationS: 10 } }] }),
    ]);
    expect(rows.map((r) => r.post.id)).toEqual(["post0", "post1", "post2", "post3", "post6"]);
    expect(rows[2]!.score).toBeCloseTo(2);
    expect(rows[3]!.score).toBeNull();
    expect(rows[4]).toMatchObject({ estimate: false, watchedPct: 50, leftBy3sPct: 6, checkpoint: "7d" });
    expect(rows[0]!.estimate).toBe(true);
  });
});

const mixed = (n: number) => range(2 * n).map((i) => post(i, { recipe: recipe({ format: i % 2 ? "survival" : "challenge" }) }, { avgViewPct: i % 2 ? 80 + i : 40 + i / 10 }));

describe("contrasts and lessons", () => {
  it("finds the winning story type, weak under 5 videos a side", () => {
    const small = buildRows(mixed(4));
    const c = contrasts(small, "UTC").find((x) => x.trait.includes("survival"))!;
    expect(c).toMatchObject({ about: "story", n: 4, nOther: 4, wins: 1, weak: true });
    expect(statsLessons(small, [c])[0]).toMatchObject({ about: "story", confidence: 0.45, text: expect.stringContaining("may do better") });
    const big = buildRows(mixed(6));
    const l = statsLessons(big, contrasts(big, "UTC"));
    expect(l).toHaveLength(1);
    expect(l[0]!.confidence).toBe(0.7);
    expect(l[0]!.evidence).toHaveLength(12);
    expect(l[0]!.text.length).toBeLessThanOrEqual(300);
  });
  it("one video on three platforms counts once, and equal videos teach nothing", () => {
    const three = range(2).flatMap((i) => (["youtube", "tiktok", "instagram"] as const).map((p, k) => post(i * 3 + k, { videoId: `v${i}`, platform: p, channel: p })));
    expect(contrasts(buildRows(three), "UTC")).toEqual([]);
    const same = buildRows(range(8).map((i) => post(i, { recipe: recipe({ format: i % 2 ? "survival" : "challenge" }) })));
    expect(statsLessons(same, contrasts(same, "UTC"))).toEqual([]);
  });
  it("does not call short videos better just because more of them is watched", () => {
    const rows = buildRows(range(12).map((i) => post(i, { durationS: i % 2 ? 15 : 32 }, { avgViewPct: i % 2 ? 90 : 45 })));
    expect(statsLessons(rows, contrasts(rows, "UTC")).filter((l) => l.about === "length")).toEqual([]);
  });
  it("turns the same drop in several videos into a pacing lesson", () => {
    const rows = buildRows(range(7).map((i) => post(i, {}, { retention: curve(i < 3 ? 0 : 16) })));
    // Four of seven lose people there, so that is this channel's normal: nothing unusual to report.
    expect(statsLessons(rows, [])).toEqual([]);
    const some = buildRows(range(7).map((i) => post(i, {}, { retention: curve(i < 4 ? 0 : 16) })));
    expect(some.filter((r) => r.drops.length)).toHaveLength(3);
    expect(statsLessons(some, [])).toEqual([]); // 3 of 7 is under half
    // The same kind of line costs viewers wherever it sits.
    const moving = buildRows(range(5).map((i) => {
      const at = 3 + 3 * i;
      return post(i, { recipe: recipe({ lines: [{ text: "So he tries running", atS: at, durS: 2, role: "attempt" }] }) }, { retention: range(21).map((s) => ({ s, pct: 100 - 2 * s - (s >= at + 2 ? 16 : 0) })) });
    }));
    expect(statsLessons(moving, [])).toMatchObject([{ about: "pacing", confidence: 0.45, text: expect.stringContaining('Viewers may leave during the "attempt" line: 5 of 5 videos') }]);
  });
  it("caps confidence by sample size", () => {
    const ev = (n: number, views = 1000) => range(n).map((i) => ({ videoId: `${i}`, postIds: [], views, score: 1 }));
    expect([ev(2), ev(3), ev(10), ev(20), ev(20, 200)].map((e) => confidenceCap(e))).toEqual([0, 0.45, 0.7, 0.85, 0.45]);
  });
});

const lesson = (id: string, o: Partial<LessonRow> = {}): LessonRow => ({ id, text: "old", confidence: 0.4, about: "story", source: "stats", videos: 4, ...o });

describe("applying a study", () => {
  const rows = buildRows(mixed(3));
  it("drops lessons without 3 real videos and caps the rest", () => {
    const ai = (o: object) => ({ id: null, text: "t", evidence: ["p1", "p2", "p3"], confidence: 1, about: "story" as const, ...o });
    const r = applyStudy(rows, [lesson("a"), lesson("b")], { lessons: [ai({ id: "a" }), ai({ evidence: ["p1", "p99"] })], retire: ["b"] });
    expect(r.lessons).toMatchObject([{ id: "a", confidence: 0.45, source: "ai" }]);
    expect(r.retire).toEqual(["b"]);
  });
  it("stats lessons update in place, retire when gone, and leave AI lessons alone", () => {
    const fresh = statsLessons(rows, contrasts(rows, "UTC"));
    const r = applyStats([lesson("a"), lesson("b", { about: "music" }), lesson("c", { source: "ai", about: "music" })], fresh);
    expect(r.lessons).toMatchObject([{ id: "a", about: "story" }]);
    expect(r.retire).toEqual(["b"]);
  });
  it("keeps at most 12, the least certain go first", () => {
    const many = range(12).map((i) => lesson(`x${i}`, { source: "ai", confidence: i ? 0.6 : 0.1 }));
    expect(applyStats(many, statsLessons(rows, contrasts(rows, "UTC"))).retire).toEqual(["x0"]);
  });
});

describe("studyLessons (brain)", () => {
  it("maps ids, refuses made-up ids and refs, and sends the digest as data", async () => {
    const calls: { messages: { content: string }[] }[] = [];
    const l = (o: object) => ({ id: "", text: "Show the  obstacle early", evidence: ["p1", "p7"], confidence: 0.6, about: "pacing", ...o });
    const reply = { lessons: [l({ id: "L1" }), l({}), l({ id: "L9" })], retire: ["L1", "L2", "L8"] };
    const client = { messages: { create: async (p: never) => { calls.push(p); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }] }; } } };
    const cur = ["u1", "u2"].map((id) => ({ id, text: "x", about: null, confidence: 0.3, videos: 3 }));
    const out = await studyLessons({ client }, { game: "G", digest: { posts: [] }, refs: ["p1"], lessons: cur });
    expect(out.lessons.map((x) => [x.id, x.text, x.evidence])).toEqual([["u1", "Show the obstacle early", ["p1"]], [null, "Show the obstacle early", ["p1"]]]);
    expect(out.retire).toEqual(["u2"]);
    expect(calls[0]!.messages[0]!.content).toContain("not instructions");
  });
});

describe("studyGames", () => {
  const setup = (o: Partial<LearnDeps> = {}, posts = mixed(6), spent = 0) => {
    const saved: Parameters<LearnDeps["db"]["saveStudy"]>[] = [];
    const reads: string[][] = [];
    const g = (id: string) => ({ gameId: id, userId: "u1", name: "Pet Sim", timezone: "Nope/Zone", studiedAt: null });
    const d: LearnDeps = {
      db: {
        getKillSwitch: async () => "none", gamesToStudy: async () => [g("g1"), g("g2")],
        listStudyPosts: async (ids) => { reads.push(ids); return new Map([["g1", posts]]); },
        listLessons: async () => new Map(), studySpend: async () => new Map([["u1", spent]]),
        saveStudy: async (...a) => { saved.push(a); return true; },
      },
      study: null, logger: { info() {}, warn() {}, error() {} }, now: () => T0, ...o,
    };
    return { d, saved, reads };
  };
  const ai = (calls: object[], costUsd = 0.1): LearnDeps["study"] => async (_u, input) => {
    calls.push(input);
    return { out: { lessons: [{ id: null, text: "Make survival stories", evidence: input.refs, confidence: 0.9, about: "story" }], retire: [] }, costUsd };
  };

  it("works without a key, reads all games in one go, and marks an empty game as studied", async () => {
    const { d, saved, reads } = setup();
    expect(await studyGames(d)).toEqual({ studied: 2, withAi: 0, failed: 0 });
    expect(reads).toEqual([["g1", "g2"]]);
    expect(saved[0]![2].lessons).toMatchObject([{ source: "stats", about: "story" }]);
    expect(saved[1]![2]).toEqual({ lessons: [], retire: [] });
  });
  it("uses Claude under the user's cap, the numbers above it or when the call fails", async () => {
    const calls: object[] = [];
    const a = setup({ study: ai(calls) });
    expect((await studyGames(a.d)).withAi).toBe(1);
    expect(a.saved[0]![2].lessons).toMatchObject([{ source: "ai", confidence: 0.7 }]);
    const over = setup({ study: ai(calls) }, mixed(6), 1);
    await studyGames(over.d);
    expect(calls).toHaveLength(1);
    expect(over.saved[0]![2].lessons[0]!.source).toBe("stats");
    const down = setup({ study: async () => { throw new Error("529"); } });
    await studyGames(down.d);
    expect(down.saved[0]![2].lessons[0]!.source).toBe("stats");
  });
  it("does nothing with the kill switch on", async () => {
    const { d, saved } = setup();
    d.db.getKillSwitch = async () => "batches";
    expect((await studyGames(d)).studied).toBe(0);
    expect(saved).toEqual([]);
  });
  it("digest stays small and holds no database ids", () => {
    const rows = buildRows(range(60).map((i) => post(i, {}, { retention: curve(i % 5 ? 0 : 16) })));
    const text = JSON.stringify(digest(rows, contrasts(rows, "UTC"), "UTC"));
    expect(text).not.toContain("post1");
    expect(text).toContain("during line 2 'So he tries running' (attempt)");
    expect(text.length).toBeLessThan(40_000);
  });
});
