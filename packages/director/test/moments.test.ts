import { describe, expect, it } from "vitest";
import { buildMoments, type DirEvent } from "../src/moments";

const ev = (t: number, kind = "number_jump", strength = 0.5, detail = `d${t}`): DirEvent => ({ t, kind, strength, detail });
const clip = { id: "c1", startT: 10, durS: 60 };

describe("buildMoments", () => {
  it("empty events: only filler, 5 s, score 0.1", () => {
    const m = buildMoments([], [clip]);
    expect(m.length).toBe(8);
    expect(m.every((x) => x.score === 0.1 && x.note === "gameplay" && x.signals.length === 0 && x.endS - x.startS === 5)).toBe(true);
    expect(m.map((x) => x.startS)).toEqual([...m.map((x) => x.startS)].sort((a, b) => a - b));
  });
  it("one event: window -2.5/+3 and note offset", () => {
    const m = buildMoments([ev(30, "number_jump", 0.6, "Wins: 0 -> 1")], [clip]).find((x) => x.signals.length)!;
    expect(m).toMatchObject({ clipId: "c1", startS: 17.5, endS: 23, t: 30, signals: ["number_jump"], note: "2.5s Wins: 0 -> 1" });
  });
  it("merges overlapping windows, score bonus per extra signal", () => {
    const m = buildMoments([ev(30, "number_jump", 0.5), ev(32, "rarity_popup", 0.7)], [clip]).filter((x) => x.signals.length);
    expect(m.length).toBe(1);
    expect(m[0]).toMatchObject({ startS: 17.5, endS: 25, signals: ["number_jump", "rarity_popup"], score: 0.8 });
  });
  it("caps at 8 s: later window starts where the previous ended", () => {
    const m = buildMoments([ev(30), ev(34), ev(38), ev(41)], [clip]).filter((x) => x.signals.length);
    for (const x of m) expect(x.endS - x.startS).toBeLessThanOrEqual(8);
    expect(m.length).toBeGreaterThan(1);
    expect(m[1].startS).toBe(m[0].endS);
  });
  it("drops a trimmed window shorter than 2 s", () => {
    const m = buildMoments([ev(30), ev(33), ev(36), ev(37)], [clip]).filter((x) => x.signals.length);
    for (const x of m) expect(x.endS - x.startS).toBeGreaterThanOrEqual(2);
  });
  it("clamps to the clip", () => {
    const m = buildMoments([ev(10.5), ev(69.5)], [clip]).filter((x) => x.signals.length);
    expect(m[0].startS).toBe(0);
    expect(m[m.length - 1].endS).toBe(60);
  });
  it("action-only moments cap at 0.4", () => {
    const m = buildMoments([ev(30, "action", 0.9)], [clip]).find((x) => x.signals.length)!;
    expect(m.score).toBe(0.4);
  });
  it("ignores events outside clips and clips under 2 s", () => {
    expect(buildMoments([ev(5)], [clip]).every((x) => x.signals.length === 0)).toBe(true);
    expect(buildMoments([ev(10.5)], [{ id: "s", startT: 10, durS: 1.9 }])).toEqual([]);
  });
  it("filler spreads over clips; max keeps best in time order", () => {
    const clips = [clip, { id: "c2", startT: 100, durS: 30 }];
    const m = buildMoments([ev(40, "fail", 0.9)], clips);
    expect(m.length).toBe(8);
    expect(new Set(m.map((x) => x.clipId)).size).toBe(2);
    const top = buildMoments([ev(20, "fail", 0.9), ev(50, "fail", 0.8), ev(65, "fail", 0.7)], [clip], { max: 2 });
    expect(top.map((x) => x.t)).toEqual([20, 50]);
  });
  it("note truncated to 300 and times on 0.1 grid", () => {
    const m = buildMoments([ev(30.04, "number_jump", 0.5, "x".repeat(80)), ev(31.26, "big_effect", 0.5, "y".repeat(80)), ev(33.33, "scene_change", 0.5, "z".repeat(80))], [clip]);
    expect(m.every((x) => x.note.length <= 300 && Math.abs(x.startS * 10 - Math.round(x.startS * 10)) < 1e-9)).toBe(true);
  });
  it("writes the cameras into the note, weakest facts dropped first", () => {
    const shots = [{ t: 25, name: "hero", hud: false }, { t: 29, name: "play", hud: true }, { t: 31, name: "side", hud: false }];
    const m = buildMoments([ev(30, "number_jump", 0.6, "Wins: 0 -> 1")], [clip], { shots }).find((x) => x.signals.length)!;
    expect(m.note).toBe("0.0s cam hero; 1.5s cam play hud; 2.5s Wins: 0 -> 1; 3.5s cam side");
    const long = buildMoments([ev(30, "action", 0.2, "w".repeat(80)), ev(30.5, "fail", 0.9, "x".repeat(80)), ev(31, "fail", 0.8, "y".repeat(80)), ev(31.5, "fail", 0.7, "z".repeat(80))], [clip], { shots }).find((x) => x.signals.length)!;
    expect(long.note.length).toBeLessThanOrEqual(300);
    expect(long.note).toContain("x".repeat(80));
    expect(long.note).not.toContain("www");
    expect(long.note).toContain("cam side");
  });
  it("keeps the whole flight when the game films it itself", () => {
    const shots = [{ t: 25, name: "play", hud: true }, { t: 26, name: "game", hud: true }, { t: 30.4, name: "hero", hud: false }];
    const m = buildMoments([ev(30, "number_jump", 0.75, "Distance: 0 -> 160 m")], [clip], { shots }).find((x) => x.signals.length)!;
    expect(m.startS).toBe(16);
    expect(m.note).toMatch(/^0\.0s cam game hud; 4\.0s Distance/);
  });
  it("a planned span carries its events, and survives the cap", () => {
    const m = buildMoments([ev(24, "number_jump", 0.5, "Wins: 0 -> 1"), ev(60, "fail", 1)], [clip], { spans: [{ t0: 20, t1: 26, label: "PLANNED a", events: true, score: 0.9 }, { t0: 40, t1: 44, label: "PLANNED b", events: true, score: 0.9 }], max: 2 });
    expect(m.map((x) => [x.span, x.signals, x.score, x.note])).toEqual([[0, ["number_jump"], 0.9, "0.0s PLANNED a; 4.0s Wins: 0 -> 1"], [1, [], 0.9, "0.0s PLANNED b"]]);
  });
  it("a highlight is kept whole, cut into parts, and nothing else is taken from it", () => {
    const m = buildMoments([ev(30, "fail", 1, "inside"), ev(60, "fail", 0.9, "outside")], [clip], { spans: [{ t0: 20, t1: 38, label: "RARE 1 in 10,000: TIME" }], max: 6 });
    const parts = m.filter((x) => x.span === 0);
    expect(parts.map((x) => [x.startS, x.endS])).toEqual([[10, 16], [16, 22], [22, 28]]);
    expect(parts[1]!.note).toBe("0.0s RARE 1 in 10,000: TIME (part 2 of 3)");
    expect(m.some((x) => x.note.includes("inside"))).toBe(false);
    expect(m.some((x) => x.note.includes("outside"))).toBe(true);
    for (const x of m.filter((y) => y.span === undefined)) expect(x.endS <= 10.3 || x.startS >= 27.7).toBe(true);
  });
});
