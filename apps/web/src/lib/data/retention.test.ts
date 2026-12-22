import { expect, it } from "vitest";
import { leaveText, thinCurve, viewSeries } from "./retention";

const drop = (onScreen: string, cause = "a frozen shot") => ({ fromS: 6, toS: 8, lostPct: 20, usualPct: 9, onScreen, cause });

it("thinCurve keeps about one point a second and the last one", () => {
  const c = thinCurve(Array.from({ length: 101 }, (_, i) => ({ s: i * 0.2, pct: 100 - i / 2 })));
  expect(c.length).toBeLessThanOrEqual(22);
  expect([c[0], c.at(-1)]).toEqual([{ s: 0, pct: 100 }, { s: 20, pct: 50 }]);
  expect(thinCurve([])).toEqual([]);
});

it("leaveText names the line on screen, else the cause", () => {
  expect(leaveText([drop("line 2 'So he tries running' (attempt), shot 3, frozen")])).toBe("Most people left at 6 s, during 'So he tries running'.");
  expect(leaveText([drop("line 1 'He can't stop (yet)' (goal), shot 1")])).toBe("Most people left at 6 s, during 'He can't stop (yet)'.");
  expect(leaveText([drop("no line, shot 3, frozen")])).toBe("Most people left at 6 s, during a frozen shot.");
  expect(leaveText([])).toMatch(/No single spot/);
  expect(leaveText(undefined)).toMatch(/Not enough views/);
});

it("viewSeries ends at the last checkpoint there is and carries a post's latest views forward", () => {
  expect(viewSeries([])).toEqual([]);
  expect(viewSeries([[{ at: 0, views: 5 }]])).toEqual([5]);
  expect(viewSeries([[{ at: 0, views: 5 }, { at: 2, views: 20 }], [{ at: 0, views: 3 }]])).toEqual([8, 8, 23]);
});
