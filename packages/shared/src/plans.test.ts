import { expect, it } from "vitest";
import { AI_CAPS_USD, FREE, isGameLocked, isPlanId, PLAN_IDS, PLANS, pricePerVideo } from "./plans";

it("is the owner's table", () => {
  const row = (k: keyof (typeof PLANS)["pro"]) => PLAN_IDS.map((id) => PLANS[id][k]);
  expect(row("label")).toEqual(["Starter", "Pro", "Studio"]);
  expect(row("priceMonthlyUsd")).toEqual([29, 49, 99]);
  expect(row("priceYearlyUsd")).toEqual([290, 490, 990]);
  expect(row("videosPerMonth")).toEqual([30, 60, 120]);
  expect(row("aiVideosPerMonth")).toEqual([0, 3, 6]);
  expect(row("maxGames")).toEqual([2, 3, Infinity]);
  expect(row("socialSets")).toEqual([1, 1, 2]);
  expect(row("aiCapUsd")).toEqual([12, 22, 42]);
  expect(FREE).toEqual({ videos: 3, maxGames: 1, storageGb: 2 });
  expect(row("storageGb")).toEqual([5, 10, 20]);
  expect(AI_CAPS_USD.free).toBe(2);
});

it("pricePerVideo", () => {
  expect(PLAN_IDS.map((id) => pricePerVideo(id, false))).toEqual([0.97, 0.82, 0.83]);
  expect(PLAN_IDS.map((id) => pricePerVideo(id, true))).toEqual([0.81, 0.68, 0.69]);
});

it("after a downgrade the oldest games keep filming", () => {
  const games = ["a", "b", "c", "d"].map((id) => ({ id }));
  const locked = (plan: Parameters<typeof isGameLocked>[0]) => games.filter((g) => isGameLocked(plan, games, g.id)).map((g) => g.id);
  expect(locked(null)).toEqual(["b", "c", "d"]);
  expect(locked("cheap")).toEqual(["c", "d"]);
  expect(locked("pro")).toEqual(["d"]);
  expect(locked("studio")).toEqual([]);
});

it("isPlanId", () => expect([isPlanId("studio"), isPlanId("gold"), isPlanId(null)]).toEqual([true, false, false]));
