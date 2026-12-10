import { describe, expect, it } from "vitest";
import { parseRecipe } from "./recipe";

const valid = {
  version: 1,
  format: "payoff-first",
  hookId: "h001",
  hookText: "1M coins in 4 minutes",
  videoType: "gameplay_highlight",
  lengthS: 20,
  shots: [{ clipId: "c1", startS: 1, endS: 4 }],
  captions: [{ text: "WAIT FOR IT", atS: 0.5 }],
  music: { trackId: "t1", energy: "high" },
  endCard: { gameName: "Pet Sim", cta: "Play now" },
  experimental: false,
  language: "en",
};

describe("parseRecipe", () => {
  it("accepts a valid recipe", () => {
    expect(parseRecipe(valid).format).toBe("payoff-first");
  });
  it("rejects end before start", () => {
    expect(() => parseRecipe({ ...valid, shots: [{ clipId: "c1", startS: 5, endS: 3 }] })).toThrow();
  });
  it("rejects a shot over 8 s", () => {
    expect(() => parseRecipe({ ...valid, shots: [{ clipId: "c1", startS: 0, endS: 9 }] })).toThrow();
  });
  it("rejects hookText over 80 chars", () => {
    expect(() => parseRecipe({ ...valid, hookText: "x".repeat(81) })).toThrow();
  });
});
