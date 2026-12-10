import { describe, expect, it } from "vitest";
import { EditError, changeTimes, planEdit } from "../src";
import { assets, clips, makeRecipe } from "./helpers";

const plan = (r = makeRecipe()) => planEdit(r, clips, assets, { endCard: true });

describe("planEdit", () => {
  it("ramps long non-payoff shots to 1.5x and keeps payoff shots real-time", () => {
    const p = plan();
    expect(p.segments.map((s) => s.speed)).toEqual([1, 1.5, 1.5, 1]);
    expect(p.segments[1]!.durS).toBeCloseTo(8 / 1.5);
  });

  it("does not ramp short non-payoff shots", () => {
    const r = makeRecipe({ shots: [
      { clipId: "a", startS: 0, endS: 3 }, { clipId: "a", startS: 0, endS: 3 }, { clipId: "b", startS: 0, endS: 3 },
    ] });
    expect(plan(r).segments.map((s) => s.speed)).toEqual([1, 1, 1]);
  });

  it("caps total length at recipe.lengthS", () => {
    const p = plan(makeRecipe({ lengthS: 15 }));
    expect(p.totalS).toBeCloseTo(15);
    const last = p.segments.at(-1)!;
    expect(last.startS + last.durS).toBeLessThanOrEqual(15 + 1e-9);
  });

  it("changes something at least every 3 s", () => {
    const r = makeRecipe({ captions: [] });
    const p = plan(r);
    const t = [...changeTimes(p), p.totalS];
    for (let i = 1; i < t.length; i++) expect(t[i]! - t[i - 1]!).toBeLessThanOrEqual(3 + 1e-9);
    expect(p.punches.length).toBeGreaterThan(0);
  });

  it("splits captions into 2-3 word chunks", () => {
    const p = plan(makeRecipe({ captions: [{ text: "ONE TWO THREE FOUR FIVE", atS: 1 }] }));
    expect(p.captions.map((c) => c.text)).toEqual(["ONE TWO THREE", "FOUR FIVE"]);
  });

  it("throws EditError for an unknown clip", () => {
    const r = makeRecipe({ shots: [{ clipId: "zzz", startS: 0, endS: 2 }] });
    expect(() => plan(r)).toThrowError(EditError);
    try { plan(r); } catch (e) { expect((e as EditError).code).toBe("UNKNOWN_CLIP"); }
  });

  it("throws EditError for a range outside the clip", () => {
    const r = makeRecipe({ shots: [{ clipId: "a", startS: 5, endS: 9 }] });
    try { plan(r); expect.unreachable(); } catch (e) { expect((e as EditError).code).toBe("BAD_RANGE"); }
  });
});
