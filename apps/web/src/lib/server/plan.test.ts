/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, it } from "vitest";
import { currentPlan, freeVideosLeft, GAME_LIMIT, mayFilm } from "./plan";

const fake = (plan: string | null, games: string[] = []) => ({
  from: (t: string) => {
    const q: any = { maybeSingle: async () => ({ data: plan && { plan }, error: null }), then: (r: any) => Promise.resolve({ data: t === "games" ? games.map((id) => ({ id })) : [], error: null }).then(r) };
    for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q;
    return q;
  },
}) as never;

it("an unknown plan counts as none", async () => {
  expect([await currentPlan(fake("studio"), "u"), await currentPlan(fake("gold"), "u"), await currentPlan(fake(null), "u")]).toEqual(["studio", null, null]);
});

it("the oldest games of the plan film, the others do not", async () => {
  const games = ["a", "b", "c", "d"];
  const can = async (plan: string | null) => (await Promise.all(games.map(async (g) => ((await mayFilm(fake(plan, games), "u", g)) ? g : "")))).join("");
  expect([await can(null), await can("cheap"), await can("pro"), await can("studio")]).toEqual(["a", "ab", "abc", "abcd"]);
  expect(GAME_LIMIT).toMatch(/^[A-Z][^{}]*[.!?]$/); // the desktop only shows plain sentences
});

it("three free videos before and after the claim, none for plans, packs and throwaway mail", () => {
  const a = { plan: null, email: "a@studio.com", trialUsedAt: null, buckets: [] };
  expect(freeVideosLeft(a)).toBe(3);
  expect(freeVideosLeft({ ...a, trialUsedAt: "x", buckets: [{ bucket: "trial", remaining: 2 }, { bucket: "pack", remaining: 9 }] })).toBe(2);
  expect(freeVideosLeft({ ...a, trialUsedAt: "x" })).toBe(0);
  expect(freeVideosLeft({ ...a, plan: "cheap" })).toBe(0);
  expect(freeVideosLeft({ ...a, buckets: [{ bucket: "pack", remaining: 1 }] })).toBe(0);
  expect(freeVideosLeft({ ...a, email: "a@mailinator.com" })).toBe(0);
});
