import { expect, it } from "vitest";
import { weeklyIdeas, type IdeasDeps } from "../src/logic/ideas";

it("searches once a week, and not at all without a key or with the stop on", async () => {
  const claimed = new Set<string>(), saved: string[] = [];
  let calls = 0, kill: "none" | "all" = "none", now = Date.parse("2026-12-30T12:00:00Z");
  const x: IdeasDeps = {
    db: {
      getKillSwitch: async () => kill,
      claimOnce: async (k) => !claimed.has(k) && !!claimed.add(k),
      saveIdeas: async (week) => { saved.push(week); },
    },
    find: async () => { calls++; return [{ format: "f", title: "t", angle: "a", skeleton: ["1", "2", "3"], sourceUrl: "https://a.example" }]; },
    logger: { info: () => {}, warn: () => {}, error: () => {} }, now: () => now,
  };
  expect(await weeklyIdeas(x)).toBe(1);
  now += 4 * 86_400_000; // Sunday, same week
  expect(await weeklyIdeas(x)).toBe(0);
  now += 86_400_000;
  kill = "all";
  expect(await weeklyIdeas(x)).toBe(0);
  kill = "none";
  expect(await weeklyIdeas(x)).toBe(1);
  expect(await weeklyIdeas({ ...x, find: null })).toBe(0);
  expect({ calls, saved }).toEqual({ calls: 2, saved: ["2026-12-28", "2027-01-04"] });
});
