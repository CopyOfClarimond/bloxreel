import { describe, expect, it } from "vitest";
import { findStories } from "../src/plan";

function fake(...replies: unknown[]) {
  const calls: any[] = [];
  return { calls, cfg: { client: { messages: { create: async (p: any) => { calls.push(structuredClone(p)); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(replies.shift()) }], usage: {} }; } } } } };
}
const index = { game: "G", scripts: [], remotes: [], hits: [] };
const sources = [{ path: "A.Config", text: "local Price =\n  40 Big = 9.3e6" }];
const shot = { id: "cook", title: "Cooking", gameName: "", whyExciting: "w", oneIn: 0, evidence: { script: "A.Config", line: 1, quote: "Price" }, whatTheViewerSees: "s", seconds: 8, camera: "game", group: "cook", normal: "",
  setupJson: "[]", stepsJson: '[{"do":"wait","seconds":1}]', cleanupJson: "[]", expect: "change" };
const story = (over = {}) => ({ id: "stone", remake: "most", premise: "A 40 win stone", goal: "g", problem: "p", result: "r", from: "a pebble", to: "a giant rock", turn: "", facts: [{ text: "It costs 40", quote: "Price = 40" }, { text: "made up", quote: "Price = 99" }, { text: "It costs 50", quote: "Price = 40" }, { text: "The big one costs $9,300,000", quote: "Big = 9.3e6" }], shots: [shot, shot, shot], ...over });
const run = (f: ReturnType<typeof fake>) => findStories(f.cfg, { index, sources, highlights: [], count: 2, avoid: ["old one"] });

describe("findStories", () => {
  it("keeps a good story and drops a fact whose quote is not in the code", async () => {
    const f = fake({ stories: [story()] });
    const r = await run(f);
    expect(r).toHaveLength(1);
    expect(r[0]!.facts).toEqual([{ text: "It costs 40", quote: "Price = 40" }, { text: "The big one costs $9,300,000", quote: "Big = 9.3e6" }]);
    expect(r[0]!.shots.map((s) => s.expect)).toEqual(["change", "change", "change"]);
    expect(f.calls).toHaveLength(1);
    const [code, ask] = f.calls[0].messages[0].content;
    expect(code.cache_control).toEqual({ type: "ephemeral" });
    expect(ask.text).toContain('{"avoid":["old one"]}');
    expect(ask.text).toContain("Plan 2 stories.");
  });
  it("refuses a remake that is no card", async () => {
    const f = fake({ stories: [story({ remake: "made-up" })] }, { stories: [] });
    expect(await run(f)).toEqual([]);
    expect(f.calls[1].messages[2].content).toContain("remake must be the id of a card");
  });
  it("the 3 of card three needs no proof, in another card it does", async () => {
    const f = fake({ stories: [story({ remake: "three", premise: "3 stones to try" }), story({ id: "b", premise: "3 stones to try" })] }, { stories: [] });
    expect((await run(f)).map((s) => s.remake)).toEqual(["three"]);
  });
  it("trends reach the prompt only when given", async () => {
    const f = fake({ stories: [story()] }, { stories: [story()] });
    await run(f);
    await findStories(f.cfg, { index, sources, highlights: [], count: 2, avoid: [], trends: [{ format: "rage", title: "t", angle: "a", skeleton: ["one"] }] });
    expect(f.calls[0].messages[0].content[1].text).not.toContain("trends");
    expect(f.calls[1].messages[0].content[1].text).toContain('"trends":[{"format":"rage"');
  });
  it("a fact quoted from a comment is thrown away", async () => {
    const f = fake({ stories: [story({ premise: "A stone", facts: [{ text: "10 million players", quote: "-- 10 million players" }, { text: "20 million players", quote: "20 million players" }, { text: "It costs 40", quote: "Price = 40 -- cheap" }] })] });
    const r = await findStories(f.cfg, { index, sources: [{ path: "A.Config", text: "-- 10 million players\n--[[\n20 million players\n]]\nPrice = 40 -- cheap" }], highlights: [], count: 2, avoid: [] });
    expect(r[0]!.facts).toEqual([{ text: "It costs 40", quote: "Price = 40 -- cheap" }]);
  });
  it("refuses a story that ends on the picture it started with", async () => {
    for (const bad of [story({ to: "A Pebble" }), story({ from: "" })]) {
      const f = fake({ stories: [bad] }, { stories: [] });
      expect(await run(f)).toEqual([]);
      expect(f.calls[1].messages[2].content).toContain("they must look very different");
    }
  });
  it("a fixed story goes back to its own place", async () => {
    const f = fake({ stories: [story({ id: "first", to: "a pebble" }), story({ id: "second" })] }, { stories: [story({ id: "first" })] });
    expect((await run(f)).map((s) => s.id)).toEqual(["first", "second"]);
  });
  it("drops a story with an unproven number and retries once with the reason", async () => {
    const bad = story({ id: "loose", premise: "A 500 win stone" });
    const f = fake({ stories: [bad] }, { stories: [story(), bad] });
    expect((await run(f)).map((s) => s.id)).toEqual(["stone"]);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1].messages[2].content).toContain("500");
  });
});
