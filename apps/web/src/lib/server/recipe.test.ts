import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRecipe, shownS } from "@bloxreel/shared";
import { bannedIn } from "../../../../../packages/brain/src/check";
import { fallbackRecipe, fetchGameInfo, pickTrack, rankLessons } from "./recipe";

const M = (id: string, len: number, score: number | null = null, note?: string) => ({ id, start_s: 0, end_s: len, heuristic_score: score, note });
const total = (r: ReturnType<typeof fallbackRecipe>) => r.shots.reduce((n, s) => n + shownS(s), 0);

describe("fallbackRecipe", () => {
  const sim = [
    M("a", 6, 0.4, "0.0s cam hero; 0.1s game asks: GET 30 SKILLS (0/30); 2.0s cam side; 4.0s SKILL: 0 -> 4; 4.1s cam play hud"),
    M("b", 8, 0.5, "0.0s cam push; 1.0s he does the dance emote; 2.0s cam top; 3.0s SKILL: 4 -> 30; 4.0s cam hero; 6.0s cam side"),
    M("c", 6, 0.6, "0.0s cam over; 0.5s sees THROW WITH 100M; 2.6s cam chase; 4.4s cam hero"),
    M("d", 5, 0.6, "0.0s cam eye; 1.0s game says: LOCKED; 2.5s cam wide"),
    M("e", 7, 1, "0.0s cam game; 2.0s Distance: 0 -> 160 m; 4.5s cam push"),
  ];
  const stats = [{ name: "SkippingLevel", from: "1", to: "7" }, { name: "SKILL", from: "0", to: "64" }];
  const again = (n: number) => sim.map((m) => ({ ...m, id: `${m.id}${n}` }));
  it("tells a story from measured facts: work with a counter, the big throw as the payoff, a punchline", () => {
    for (let n = 0; n < 20; n++) {
      const r = fallbackRecipe(again(n), "Tower Game", "gameplay_highlight", stats);
      const text = [r.hookText, ...r.lines.map((l) => l.text)].join(" | ");
      expect(r.counters).toEqual(expect.arrayContaining([expect.objectContaining({ label: "SKILL", from: 0, to: 64 }), expect.objectContaining({ unit: "m", to: 160 })]));
      expect(r.shots.at(-2)!.clipId).toBe(`e${n}`); // the throw comes right before the closing shot
      expect(r.sfx.some((s) => s.id === "boom")).toBe(true);
      expect(r.lines.at(-1)!.role).toBe("result");
      expect(text).not.toMatch(/\d to \d/);
      expect(bannedIn(text)).toEqual([]);
    }
  });
  it("is different from video to video, and never repeats a recent premise", () => {
    const all = Array.from({ length: 30 }, (_, n) => fallbackRecipe(again(n), "Tower Game", "gameplay_highlight", stats));
    expect(new Set(all.map((r) => r.hookText)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((r) => r.lines.map((l) => l.text).join())).size).toBeGreaterThanOrEqual(20);
    const first = fallbackRecipe(sim, "G", "gameplay_highlight", stats).hookText;
    expect(fallbackRecipe(sim, "G", "gameplay_highlight", stats, [first.toUpperCase()]).hookText).not.toBe(first);
  });
  it("cuts fast, fills the phone, stays inside one camera and off the HUD", () => {
    const r = fallbackRecipe(sim, "G", "gameplay_highlight", stats);
    expect(total(r) / r.shots.length).toBeLessThan(2.2);
    expect(r.shots.every((s) => s.frame === (s.clipId === "e" && s.startS < 4.5 ? "wide" : "fill"))).toBe(true); // e opens on the game camera
    expect(r.shots.some((s) => s.clipId === "a" && s.endS > 4.2)).toBe(false);
    for (const s of r.shots.filter((x) => x.clipId === "b")) expect([2, 4, 6].some((cut) => s.startS < cut - 0.05 && s.endS > cut + 0.05)).toBe(false);
  });
  it("a fall is told with its ledge", () => {
    const r = fallbackRecipe([M("a", 6, 0.1, "0.0s cam hero; 3.0s cam side"), M("b", 8, 0.9, "0.0s cam hero; 0.1s looks down a big drop; 1.3s cam drop; 3.5s fell 120 studs; 5.0s cam top"), M("c", 6, 0.1, "0.0s cam push; 3.0s cam wide")], "G");
    expect(r.format).toBe("physics-fail");
    expect(r.lines.length).toBeGreaterThanOrEqual(3);
    expect(r.sfx.some((s) => s.id === "fail")).toBe(true);
    const drop = r.shots.findIndex((x) => x.clipId === "b" && x.startS > 1.2 && x.startS < 3);
    expect(r.shots[drop - 1]!.clipId).toBe("b"); // the ledge, then the drop, nothing in between
  });
  it("every text can be read, none overlap, all end inside the video", () => {
    for (const ms of [sim, sim.slice(0, 2), sim.slice(2), sim.slice(4)]) {
      const r = fallbackRecipe(ms, "G", "gameplay_highlight", stats);
      r.lines.forEach((l, i) => {
        expect(l.atS + l.durS).toBeLessThanOrEqual(total(r) + 0.01);
        if (r.lines[i + 1]) expect(l.atS + l.durS).toBeLessThanOrEqual(r.lines[i + 1]!.atS + 0.01);
      });
    }
  });
  it("without facts it shows the game's name and no claim", () => {
    const r = fallbackRecipe([M("a", 6), M("b", 6), M("c", 6), M("d", 6)], "Tower Game");
    expect(r.hookText).toBe("Tower Game");
    expect(r.lines).toEqual([]);
  });
  it("footage without a single fact still gets a joke, and claims nothing", () => {
    for (let n = 0; n < 12; n++) {
      const r = fallbackRecipe(Array.from({ length: 10 }, (_, i) => M(`q${n}-${i}`, 5, 0.1, "0.0s gameplay; 0.0s cam hero; 1.6s cam side; 3.4s cam chase")), "Tower Game");
      expect(r.hookText).not.toBe("Tower Game");
      expect(r.lines.length).toBeGreaterThanOrEqual(3);
      expect(r.lines.every((l) => !/\d/.test(l.text) && !l.evidence.length)).toBe(true);
      expect(bannedIn(JSON.stringify(r.lines))).toEqual([]);
    }
  });
  it("skips an uneventful opening (loading screen) when there is enough else", () => {
    const r = fallbackRecipe(Array.from({ length: 8 }, (_, i) => M(`c${i}`, 5, 0.1, "gameplay")), "G");
    expect(r.shots.map((s) => s.clipId)).not.toContain("c0");
  });
  it.each([[1, 2], [1, 0.6], [2, 3], [3, 8], [12, 8], [12, 2], [20, 30]])("%i clips of %f s always give a valid length", (n, len) => {
    const r = fallbackRecipe(Array.from({ length: n }, (_, i) => M(`c${i}`, len, i / 20)), "A game name that is much longer than forty characters in total");
    expect(() => parseRecipe(r)).not.toThrow();
    expect(total(r)).toBeGreaterThanOrEqual(12);
    expect(r.shots.every((s) => s.startS >= 0 && s.endS <= len + 1e-9)).toBe(true);
  });
  it("throws with no clips", () => expect(() => fallbackRecipe([], "G")).toThrow());
});

describe("rare moments", () => {
  const R = (id: string, n: number) => M(id, 8, 1, n ? `0.0s RARE 1 in ${n.toLocaleString("en-US")}${n === 10000 ? ": CHRONOS THROW" : ": The secret"} (part 1 of 2)` : "0.0s NORMAL an ordinary throw; 0.1s cam game hud");
  const film = (n: number) => [M(`i${n}`, 6, 0.1, "0.0s gameplay; 0.0s cam hero"), R(`n${n}`, 0), R(`a${n}`, 100), R(`b${n}`, 1000), R(`c${n}`, 10000), R(`d${n}`, 10000)];
  it("climbs from the ordinary one to the rarest, and never claims luck", () => {
    for (let n = 0; n < 25; n++) {
      const r = fallbackRecipe(film(n), "Stone Game"), text = [r.hookText, ...r.lines.map((l) => l.text)].join(" | ");
      expect(r.format).toBe("rare-moment");
      expect(r.hookText).toMatch(/10,000/);
      expect(text).toMatch(/1 in 100:.*1 in 1,000:.*1 in 10,000:/);
      expect(text).not.toMatch(/luck|first try|tries|finally|he got|he hit|chance/i);
      expect(bannedIn(text)).toEqual([]);
      const order = r.shots.slice(2).map((s) => s.clipId[0]);
      expect(order.join("")).toMatch(/^n+a+b+[cd]+$/);
      expect(total(r)).toBeGreaterThanOrEqual(12);
      r.lines.forEach((l, i) => expect(l.atS + l.durS).toBeLessThanOrEqual((r.lines[i + 1]?.atS ?? total(r)) + 0.01));
    }
  });
  it("works without odds, and for one tier only", () => {
    const r = fallbackRecipe([R("n", 0), M("k", 8, 1, "0.0s RARE A Kraken rises out of the sea (part 1 of 3); 0.0s cam vista; 3.2s cam vista"), M("l", 8, 1, "0.0s RARE A Kraken rises out of the sea (part 2 of 3)"), M("m", 8, 1, "0.0s RARE A Kraken rises out of the sea (part 3 of 3)")], "Stone Game");
    expect(r.format).toBe("rare-moment");
    expect(JSON.stringify(r.lines)).not.toMatch(/1 in /);
  });
});

it("rankLessons: confidence first, steered by the owner, evidence as text", () => {
  const l = (text: string, confidence: number, weight = 0) => ({ text, confidence, weight, evidence: [{ videoId: "a", views: 900 }, { videoId: "b", views: 300 }] });
  const out = rankLessons([l("low", 0.3), l("less", 0.8, -1), l("high", 0.7), l("more", 0.6, 1)]);
  expect(out.map((x) => x.text)).toEqual(["more", "high", "less", "low"]);
  expect(out[0]).toEqual({ text: "more", evidence: "2 videos, 1200 views", weight: expect.closeTo(0.9) });
  expect(rankLessons([{ ...l("odd", 1, 1), evidence: null }])[0]).toMatchObject({ evidence: "0 videos, 0 views", weight: 1 });
});

it("pickTrack maps vibe and random to a track id, unknown vibe to hype", () => {
  expect(pickTrack("chill", () => 0)).toBe("chill-1");
  expect(pickTrack("nope", () => 0.999)).toBe("hype-4");
  expect(pickTrack(undefined, () => 0.5)).toBe("hype-3");
});

describe("fetchGameInfo", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reads, trims and caps the public fields", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ data: [{ name: "X", description: "a\n\nb" + "z".repeat(3000), genre: "All", genre_l1: "Simulation", genre_l2: "Incremental" }] }));
    const g = (await fetchGameInfo(1))!;
    expect(g).toMatchObject({ name: "X", genre: "Simulation, Incremental" });
    expect(g.description.startsWith("a b")).toBe(true);
    expect(g.description).toHaveLength(1000);
  });
  it("null when Roblox is down or knows nothing", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    expect(await fetchGameInfo(1)).toBeNull();
    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));
    expect(await fetchGameInfo(1)).toBeNull();
  });
});
