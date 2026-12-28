import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { FORMATS } from "./formats";
import { parseRecipe, readS, shownS } from "./recipe";

const shot = { clipId: "c1", startS: 0, endS: 6, frame: "fill" };
const valid = {
  version: 2, format: "challenge", hookText: "One rock blocks the whole map", hookEvidence: ["Strength: 3"],
  videoType: "gameplay_highlight", story: { goal: "g", obstacle: "o", result: "r" },
  shots: [shot, { ...shot, speed: 2 }, { ...shot, endS: 4, freezeEndS: 1 }],
  lines: [{ text: "He has 3.", atS: 3, durS: 1.5, role: "obstacle", evidence: [] }],
  sfx: [{ atS: 3, id: "tick" }], music: { trackId: "auto", energy: "mid" }, ending: { nameTag: "Rock Game" },
  lengthS: 14, experimental: false, language: "en",
};

describe("parseRecipe", () => {
  it("accepts a valid recipe and defaults speed to 1", () => {
    const r = parseRecipe(valid);
    expect(r.shots[0]!.speed).toBe(1);
    expect(r.shots.map(shownS)).toEqual([6, 3, 5]);
  });
  it("the name tag passes the word guard", () => {
    const tag = (nameTag: string) => parseRecipe({ ...valid, ending: { nameTag } }).ending.nameTag;
    expect([tag("Free Robux"), tag("Paper.io")]).toEqual(["", "Paper.io"]);
  });
  it("takes a shape, and an old recipe without one still parses", () => {
    expect(parseRecipe(valid).shape).toBeUndefined();
    expect(parseRecipe(JSON.parse(JSON.stringify(parseRecipe({ ...valid, shape: "legend" })))).shape).toBe("legend");
  });
  it("a version 1 row fails cleanly and its format still has a label", () => {
    const v1 = { version: 1, format: "wait-for-it", hookId: "h061", hookText: "Watch", lengthS: 20, shots: [{ clipId: "a", startS: 0, endS: 4 }], captions: [], endCard: { gameName: "G", cta: "Play" } };
    expect(() => parseRecipe(v1)).toThrow(ZodError);
    expect(FORMATS.find((f) => f.id === v1.format)?.name).toBeTruthy();
  });
  it.each([
    ["end before start", { shots: [{ ...shot, startS: 5, endS: 3 }] }],
    ["shot over 8 s", { shots: [{ ...shot, endS: 9 }] }],
    ["too short", { shots: [shot], lengthS: 6 }],
    ["too long", { shots: Array(7).fill(shot), lengthS: 42 }],
    ["length that does not match", { lengthS: 20 }],
    ["premise over 40", { hookText: "x".repeat(41) }],
    ["line over 42", { lines: [{ ...valid.lines[0], text: "x".repeat(43) }] }],
    ["odd speed", { shots: [{ ...shot, speed: 4 }, shot, shot] }],
  ])("rejects %s", (_n, over) => expect(() => parseRecipe({ ...valid, ...over })).toThrow());
});

it("readS follows the reading-time formula", () => {
  expect(readS("Go.")).toBe(1.2);
  expect(readS("x".repeat(30))).toBeCloseTo(2.4);
});
