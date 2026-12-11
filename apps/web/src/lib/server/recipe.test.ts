import { describe, expect, it } from "vitest";
import { parseRecipe } from "@bloxreel/shared";
import { fallbackRecipe, pickPlanned, pickTrack } from "./recipe";

const M = (id: string, s: number, e: number, score: number | null = null) => ({ id, start_s: s, end_s: e, heuristic_score: score });

describe("fallbackRecipe", () => {
  it("is a valid Recipe, best clip first then stored order, 4 s windows (25% in for long clips), moment ids as clipIds", () => {
    const r = fallbackRecipe([M("a", 0, 30, 1), M("b", 0, 20, 9), M("c", 0, 5, 5)], "Tower Game");
    expect(() => parseRecipe(r)).not.toThrow();
    expect(r.shots.map((s) => s.clipId)).toEqual(["b", "a", "c"]);
    expect(r.shots[0]).toEqual({ clipId: "b", startS: 5, endS: 9 });
    expect(r.shots[2]).toEqual({ clipId: "c", startS: 0, endS: 4 });
    expect(r.endCard.gameName).toBe("Tower Game");
  });
  it("stops adding shots after ~15 s and keeps lengthS in range", () => {
    const r = fallbackRecipe([M("a", 0, 9), M("b", 0, 9), M("c", 0, 9), M("d", 0, 9), M("e", 0, 9)], "G");
    expect(r.shots).toHaveLength(4);
    expect(r.lengthS).toBeGreaterThanOrEqual(15);
  });
  it("throws with no clips", () => expect(() => fallbackRecipe([], "G")).toThrow());
});

describe("pickTrack", () => {
  it("maps vibe and random to a track id, unknown vibe to hype", () => {
    expect(pickTrack("chill", () => 0)).toBe("chill-1");
    expect(pickTrack("nope", () => 0.999)).toBe("hype-4");
    expect(pickTrack(undefined, () => 0.5)).toBe("hype-3");
  });
});

describe("pickPlanned", () => {
  const ok = fallbackRecipe([M("a", 0, 10)], "G");
  it("accepts a brain recipe whose clips exist", () => expect(pickPlanned([ok], new Set(["a"]))).toEqual(ok));
  it("rejects demo output, invalid recipes and unknown clip ids", () => {
    expect(pickPlanned({ hook: "x" }, new Set(["a"]))).toBeNull();
    expect(pickPlanned([{ nope: 1 }], new Set(["a"]))).toBeNull();
    expect(pickPlanned([ok], new Set(["zzz"]))).toBeNull();
    expect(pickPlanned([], new Set(["a"]))).toBeNull();
  });
});
