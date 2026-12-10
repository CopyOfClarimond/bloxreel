import { describe, expect, it } from "vitest";
import { FORMAT_IDS } from "./formats";
import { fillHook, HOOK_PLACEHOLDERS, HOOK_STRUCTURES, SEED_HOOKS } from "./hooks";

const typical = { game: "Pet Sim", number: "1M", item: "pet", rarity: "Secret", time: "4 min" };

describe("fillHook", () => {
  it("fills placeholders", () => {
    expect(fillHook("{number} in {time}", typical)).toBe("1M in 4 min");
  });
  it("throws on a missing placeholder", () => {
    expect(() => fillHook("{number} in {time}", { number: 5 })).toThrow();
  });
});

describe("SEED_HOOKS", () => {
  it("has 60 hooks, unique ids, known structures", () => {
    expect(SEED_HOOKS).toHaveLength(60);
    expect(new Set(SEED_HOOKS.map((h) => h.id)).size).toBe(60);
    for (const h of SEED_HOOKS) expect(HOOK_STRUCTURES).toContain(h.structure);
  });
  it("covers every structure at least 3 times", () => {
    for (const s of HOOK_STRUCTURES) expect(SEED_HOOKS.filter((h) => h.structure === s).length).toBeGreaterThanOrEqual(3);
  });
  it("uses only known placeholders and fills to 8 words or fewer", () => {
    for (const h of SEED_HOOKS) {
      for (const [, key] of h.template.matchAll(/\{(\w+)\}/g)) expect(HOOK_PLACEHOLDERS as readonly string[]).toContain(key);
      expect(fillHook(h.template, typical).split(/\s+/).length).toBeLessThanOrEqual(8);
    }
  });
});

describe("formats", () => {
  it("has unique ids", () => {
    expect(new Set(FORMAT_IDS).size).toBe(FORMAT_IDS.length);
  });
});
