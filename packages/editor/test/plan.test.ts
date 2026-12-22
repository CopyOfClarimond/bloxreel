import { describe, expect, it } from "vitest";
import { EditError, planEdit, SAFE } from "../src";
import { fitText, printable, textWidth } from "../src/metrics";
import { BAND, LOW_TAG_BOTTOM, STROKE } from "../src/plan";
import { assets, clips, makeRecipe } from "./helpers";

const plan = (over = {}, a = {}) => planEdit(makeRecipe(over), clips, { ...assets, ...a });
const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof EditError ? e.code : String(e); } };

describe("planEdit", () => {
  it("applies speed and freeze, and lays shots end to end on whole frames", () => {
    const p = plan();
    expect(p.segments.map((s) => [s.startS, s.durS])).toEqual([[0, 4], [4, 4], [8, 7]]);
    expect(p.totalS).toBe(15);
  });
  it("crops a square for wide and 9:16 around the focus for fill, inside the picture", () => {
    const [w, f] = plan().segments;
    expect(w!.crop.w / w!.crop.h).toBeCloseTo(1, 2);
    expect(w!.backdrop).toBeDefined();
    expect(f!.crop.w / f!.crop.h).toBeCloseTo(9 / 16, 2);
    expect(f!.crop.x + f!.crop.w).toBeLessThanOrEqual(1920);
    expect(f!.crop.x).toBeGreaterThan(1200);
    expect(f!.zoom.x).toBeGreaterThan(0.5);
  });
  it("handles clips that are already narrower than the target", () => {
    const tall = { t: { ...clips.a!, width: 500, height: 1104 } };
    const s = planEdit(makeRecipe({ shots: [{ clipId: "t", startS: 0, endS: 8, speed: 0.5, frame: "fill" }], lengthS: 16 }), tall, assets).segments[0]!;
    expect(s.crop.w).toBe(500);
    expect(s.crop.h).toBeLessThanOrEqual(890);
  });
  it("cuts a line short when the next one starts, and drops lines past the end", () => {
    const L = (atS: number, durS: number) => ({ text: "Hi there", atS, durS, role: "goal" as const, evidence: [] });
    expect(plan({ lines: [L(5, 3), L(2, 6), L(30, 2)] }).lines.map((l) => [l.startS, l.endS])).toEqual([[2, 5], [5, 8]]);
  });
  it.each([
    "W".repeat(40), "WWWW ".repeat(8).trim(), "EVERY UPGRADE BREAKS IT AGAIN AND AGAIN!", "Hi", "Ünïcödé straße ЖЖЖЖЖЖЖЖЖЖЖЖЖЖ ЖЖЖЖЖЖЖ",
  ])("keeps %s inside the safe box", (text) => {
    const p = plan({ hookText: text, lines: [{ text, atS: 3, durS: 2, role: "result", evidence: [] }], ending: { nameTag: text + text } });
    for (const b of [p.hook!, p.lines[0]!, p.nameTag!]) for (const w of b.words) {
      const pad = w.size * STROKE;
      expect(w.cx - w.w / 2).toBeGreaterThanOrEqual(SAFE.left - 1);
      expect(w.cx + w.w / 2).toBeLessThanOrEqual(SAFE.right + 1);
      expect(w.y - w.size * 0.75 - pad).toBeGreaterThanOrEqual(BAND.top - 5); // the hook starts just below the top bar
      expect(w.y + w.size * 0.25 + pad).toBeLessThanOrEqual(SAFE.bottom);
    }
  });
  describe("texts around a wide shot", () => {
    const shot = (frame: "wide" | "fill", s: number) => ({ clipId: "a", startS: 0, endS: s, speed: 1 as const, frame });
    const L = (atS: number, durS: number, text = "Now it gets a green sweater.") => ({ text, atS, durS, role: "result" as const, evidence: [] });
    const top = (b: { words: { y: number; size: number }[] }) => Math.min(...b.words.map((w) => w.y - w.size * (0.75 + STROKE)));
    const bottom = (b: { words: { y: number; size: number }[] }) => Math.max(...b.words.map((w) => w.y + w.size * (0.25 + STROKE)));
    it.each(["Go.", "Now it gets a green sweater.", "So he keeps going all the way up again and again and again."])("puts %s in the blur above the square when most of it is over a wide shot", (text) => {
      const [a, b] = plan({ shots: [shot("fill", 5), shot("wide", 5), shot("fill", 5)], lines: [L(4.5, 2, text), L(9.5, 2, text)] }).lines;
      expect(top(a!)).toBeGreaterThanOrEqual(BAND.top - 5);
      expect(bottom(a!)).toBeLessThanOrEqual(BAND.bottom);
      expect(top(b!)).toBeGreaterThan(900);
    });
    it("ends the hook when such a line starts, but never before it can be read", () => {
      const shots = [shot("wide", 7), shot("wide", 7)], hookText = "One rock blocks the whole map"; // 2.3 s to read
      const late = plan({ hookText, shots, lines: [L(2.3, 2)] }), early = plan({ hookText, shots, lines: [L(1, 3)] });
      expect(late.hook!.endS).toBeLessThanOrEqual(late.lines[0]!.startS);
      expect(bottom(late.hook!)).toBeLessThanOrEqual(BAND.bottom); // off the game's own bar
      expect(bottom(late.lines[0]!)).toBeLessThanOrEqual(BAND.bottom);
      expect(early.hook!.endS).toBeGreaterThanOrEqual(2.3);
      expect(top(early.lines[0]!)).toBeGreaterThan(900);
    });
    it("moves the game name down only when the last line is in the blur", () => {
      const wide = plan({ shots: [shot("fill", 7), shot("wide", 7)], lines: [L(11, 3)] }), fill = plan({ shots: [shot("wide", 7), shot("fill", 7)], lines: [L(11, 3)] });
      expect(bottom(wide.nameTag!)).toBeLessThanOrEqual(LOW_TAG_BOTTOM);
      expect(top(wide.nameTag!)).toBeGreaterThan(1200);
      expect(bottom(fill.nameTag!)).toBeLessThan(600);
    });
  });
  it("shows the premise huge first only, with no boxed copy at the top after it", () => {
    const p = plan();
    expect(p.hook!.endS).toBeLessThanOrEqual(p.lines[0]!.startS);
    expect(p).not.toHaveProperty("premise");
  });
  it("words come in one after the other; numbers get their own colour, else the last word does", () => {
    const words = plan().lines[0]!.words;
    expect(words.map((w) => w.text).join(" ")).toBe("It needs 500 strength.");
    expect(words.map((w) => w.color !== "white")).toEqual([false, false, true, false]);
    expect(words[3]!.atS).toBeGreaterThan(words[0]!.atS);
    expect(plan().lines[1]!.words.at(-1)!.color).not.toBe("white");
  });
  it("shows no second copy of the game name", () => {
    expect(plan().nameTag).toBeDefined();
    expect(plan({ hookText: "Test Game" }).nameTag).toBeUndefined();
  });
  it("keeps the closing line when it ends a hair after the last shot", () => {
    const shot = (startS: number, endS: number) => ({ clipId: "a", startS, endS, speed: 1 as const, frame: "fill" as const });
    const p = plan({ music: { trackId: "hype-2", energy: "high" }, shots: [shot(0, 4.1), shot(0, 3.8), shot(1, 4.1), shot(0, 5)], lines: [{ text: "Done now", atS: 15.5, durS: 1.6, role: "result", evidence: [] }] }, { musicPath: "m.mp3" });
    expect(p.lines).toHaveLength(1);
    expect(p.lines[0]!.endS).toBeCloseTo(p.totalS, 1);
  });
  it("snaps cuts to the beat and keeps texts on their picture", () => {
    const r = { music: { trackId: "hype-2", energy: "high" as const } }; // 120 bpm
    const shot = (startS: number, endS: number) => ({ clipId: "a", startS, endS, speed: 1 as const, frame: "fill" as const });
    const p = plan({ ...r, shots: [shot(0, 4.1), shot(0, 3.8), shot(1, 4.1), shot(0, 5)], sfx: [{ atS: 4.1, id: "hit" }], lines: [{ text: "Now", atS: 7.9, durS: 2, role: "goal", evidence: [] }] }, { musicPath: "m.mp3", sfxDir: "s" });
    for (const s of p.segments) expect(Math.abs(s.startS * 2 - Math.round(s.startS * 2))).toBeLessThan(0.07);
    expect(p.sfx[0]!.atS).toBeCloseTo(p.segments[1]!.startS, 1);
    expect(p.lines[0]!.startS).toBeCloseTo(p.segments[2]!.startS, 1);
    expect(p.segments[1]!.hits).toHaveLength(1);
    expect(p.segments[0]!.hits).toHaveLength(0);
    expect(p.flashes).toHaveLength(1);
    expect(plan(r).segments.map((s) => s.durS)).toEqual([4, 4, 7]); // no music, no snapping
  });
  it("counters fit the safe box", () => {
    const c = plan({ counters: [{ label: "DISTANCE", unit: "m", from: 0, to: 9999999, atS: 3, durS: 2 }] }).counters[0]!;
    expect(textWidth("9999999 m", c.size)).toBeLessThanOrEqual(SAFE.right - SAFE.left);
    expect(c.label!.text).toBe("DISTANCE");
  });
  it("builds sfx paths in the folder's own style", () => {
    expect(plan().sfx).toEqual([]);
    expect(plan({}, { sfxDir: "\\\\?\\C:\\app\\sfx" }).sfx[0]!.path).toBe("\\\\?\\C:\\app\\sfx\\tick.wav");
    expect(plan({}, { sfxDir: "/a/sfx" }).sfx[1]!.path).toBe("/a/sfx/hit.wav");
  });
  it("throws typed errors", () => {
    const shot = { clipId: "a", startS: 5, endS: 9, speed: 1 as const, frame: "fill" as const };
    expect(code(() => plan({ shots: [{ ...shot, clipId: "zzz" }] }))).toBe("UNKNOWN_CLIP");
    expect(code(() => plan({ shots: [shot] }))).toBe("BAD_RANGE");
    expect(code(() => plan({ version: 1 as never }))).toBe("BAD_RECIPE");
  });
});

describe("fitText", () => {
  it("prefers one line, then two balanced ones", () => {
    expect(fitText("He has 3.", 800, 66)).toEqual({ lines: ["He has 3."], size: 66 });
    const two = fitText("So he trains on the tiny rocks.", 800, 66);
    expect(two.lines).toHaveLength(2);
    for (const l of two.lines) expect(textWidth(l, two.size)).toBeLessThanOrEqual(800);
  });
  it("drops emoji and straightens quotes", () => expect(printable("It’s 🔥 on")).toBe("It's on"));
});
