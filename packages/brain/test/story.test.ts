import { describe, expect, it } from "vitest";
import { parseRecipe } from "@bloxreel/shared";
import { bannedIn, checkDraft, numbersIn, tidyDraft, type CheckCtx, type Draft, salvage } from "../src/check";
import { WRITER_SYSTEM } from "../src/prompts/writer";
import { parseNote, planStory, type StoryInput } from "../src/story";

const input: StoryInput = {
  game: { name: "Stone Game", genre: "simulator", description: "Throw stones", mechanics: [], currencies: [], rarityWords: [] },
  lessons: [], recentPremises: [], plan: "cheap", videoType: "gameplay_highlight",
  moments: [
    { id: "uuid-a", clipId: "uuid-a", startS: 0, endS: 6, signals: [], score: 0.4, note: '2.5s pressed "throw"; 4.0s need 40 wins' },
    { id: "uuid-b", clipId: "uuid-b", startS: 0, endS: 5.5, signals: [], note: "2.5s Wins: 0 -> 1" },
    { id: "uuid-c", clipId: "uuid-c", startS: 0, endS: 6, signals: [] },
  ],
  facts: { stats: [{ name: "Wins", from: "0", to: "1" }], seconds: 60 },
  frames: [{ momentId: "uuid-a", jpegs: ["AAA", "BBB", "CCC"] }, { momentId: "uuid-b", jpegs: ["DDD"] }],
};
const shot = (moment: string, startS: number, endS: number, over = {}) =>
  ({ moment, startS, endS, speed: 1, frame: "fill", focusX: 0.5, focusY: 0.5, zoom: 1, freezeEndS: 0, ...over });
const line = (text: string, atS: number, durS: number, role: string, evidence: string[]) => ({ text, atS, durS, role, evidence });
const draft = {
  noStory: false, missing: "", format: "progression", story: { goal: "a stone", obstacle: "40 wins", result: "1 win" },
  premise: { text: "One win is all he has", evidence: ["m1.f1"] },
  shots: [shot("m1", 0, 3), shot("m1", 3, 6), shot("m3", 0, 2), shot("m3", 2, 5), shot("m2", 0, 2), shot("m2", 2, 5, { zoom: 1.3, freezeEndS: 0.5 })],
  lines: [
    line("This stone costs 40 wins.", 2.5, 2.1, "goal", ["m1.e2"]),
    line("So he throws the free one.", 5, 2.2, "attempt", ["m1.e1"]),
    line("It sinks.", 7.5, 1.3, "obstacle", ["m1.f3"]),
    line("Wins: 1. Only 39 to go?", 13.5, 2.5, "result", ["m2.e1"]),
  ],
  resultAtS: 13.4, dipAtS: 12.4, sfx: [{ atS: 13.4, id: "hit" }], energy: "mid",
  otherPremises: [{ text: "40 wins. He has one.", evidence: ["m1.e2"] }], counters: [{ label: "WINS", unit: "", from: 0, to: 1, atS: 8, durS: 2, evidence: ["m2.e1"] }],
};
const good = { ...draft, lines: [...draft.lines.slice(0, 3), line("1 win. A long way to go.", 13.5, 2.1, "result", ["m2.e1"])] };
const pass = { rejects: [], retell: "ok", swipeSecond: -1, bestPremise: "", deleteLine: "", pass: true };
const ctx: CheckCtx = {
  evidence: new Map([["m1.e1", 'pressed "throw"'], ["m1.e2", "need 40 wins"], ["m1.f1", ""], ["m1.f3", ""], ["m2.e1", "Wins: 0 -> 1"]]),
  moments: new Map([["m1", 6], ["m2", 5.5], ["m3", 6]]), recentPremises: [],
};
const D = (over: object = {}) => ({ ...structuredClone(good), ...over }) as unknown as Draft;

function fake(...replies: unknown[]) {
  const calls: any[] = [];
  const create = async (p: any, o: any) => {
    calls.push(structuredClone({ ...p, opts: o }));
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(replies.shift()) }], usage: { input_tokens: 10, output_tokens: 10 } };
  };
  return { cfg: { client: { messages: { create } }, log: () => {} }, calls };
}

describe("checkDraft", () => {
  it("passes a true, well-timed draft", () => expect(checkDraft(D(), ctx)).toEqual([]));
  it.each<[string, object, RegExp]>([
    ["a number that is nowhere in its evidence", { lines: draft.lines }, /number 39/],
    ["a number proven only elsewhere", { premise: { text: "40 wins for one stone", evidence: ["m1.e1"] } }, /number 40/],
    ["unknown evidence", { premise: { text: "One win", evidence: ["m9.e1"] } }, /does not exist/],
    ["missing evidence", { premise: { text: "One win", evidence: [] } }, /no evidence/],
    ["banned wording", { premise: { text: "Wait for it... the win", evidence: ["m1.f1"] } }, /banned/],
    ["I and we", { premise: { text: "I have one win", evidence: ["m1.f1"] } }, /automated/],
    ["long premise", { premise: { text: "x".repeat(41), evidence: ["m1.f1"] } }, /41 characters/],
    ["a shot outside its moment", { shots: [shot("m1", 0, 7.5), ...good.shots.slice(1)] }, /inside 0-6/],
    ["an unknown moment", { shots: [...good.shots, shot("m7", 0, 2)] }, /does not exist/],
    ["a counter that was not measured", { counters: [{ ...draft.counters[0], to: 7 }] }, /whole numbers from its evidence/],
    ["a slow edit", { shots: [shot("m1", 0, 6), shot("m3", 0, 5), shot("m2", 0, 5)] }, /cut more often/],
    ["too short", { shots: [shot("m1", 0, 6)] }, /add up to 6/],
    ["an early result", { resultAtS: 6 }, /last quarter/],
    ["text over the moment before the result", { lines: [...good.lines.slice(0, 2), line("It sinks.", 12, 1.3, "obstacle", ["m1.f3"]), good.lines[3]] }, /gap without text/],
    ["overlap", { lines: [line("This stone costs 40 wins.", 2.5, 4, "goal", ["m1.e2"]), ...good.lines.slice(1)] }, /overlaps/],
    ["unreadable speed", { lines: [line("This stone costs 40 wins.", 2.5, 0.8, "goal", ["m1.e2"]), ...good.lines.slice(1)] }, /too short to read/],
  ])("rejects %s", (_n, over, why) => expect(checkDraft(D(over), ctx).join("\n")).toMatch(why));
  it("rejects a premise that was used before", () => {
    expect(checkDraft(D(), { ...ctx, recentPremises: ["one win is all he HAS!"] }).join()).toMatch(/already used/);
  });
});

it("tidyDraft repairs small slips and leaves big ones", () => {
  const t = tidyDraft(D({
    shots: [shot("m1", 0, 6.2), ...good.shots.slice(1)],
    lines: [line("This stone costs 40 wins.", 1.5, 1, "goal", ["m1.e2"]), line("So he throws the free one.", 5, 9, "attempt", ["m1.e1"]), ...good.lines.slice(2)],
  }), ctx);
  expect(t.shots[0]!.endS).toBe(6);
  expect(t.lines[0]!.durS).toBeCloseTo(0.4 + 25 / 15, 1);
  expect(t.lines[0]!.atS).toBeCloseTo(0.4 + 21 / 15, 1);
  expect(t.lines[1]!.durS).toBe(2.5);
  expect(tidyDraft(D({ shots: [shot("m1", 0, 8)] }), ctx).shots[0]!.endS).toBe(8);
});

it("tidyDraft drops a name the writer added to an id, and leaves unknown ids", () => {
  const named = D({ shots: [shot("m1 burger wrap", 0, 3), ...good.shots.slice(1)], premise: { text: good.premise.text, evidence: ["m1.f1 the stone"] } });
  expect(checkDraft(tidyDraft(named, ctx), ctx)).toEqual([]);
  const unknown = tidyDraft(D({ shots: [shot("m99 x", 0, 3), ...good.shots.slice(1)] }), ctx);
  expect(unknown.shots[0]!.moment).toBe("m99 x");
  expect(checkDraft(unknown, ctx).join()).toMatch(/does not exist/);
});

it("the ending holds the finished thing when the game's camera lets go", () => {
  const shots = [...good.shots.slice(0, 4), shot("m2", 2, 5)];
  const at = (t: number) => tidyDraft(D({ shots }), { ...ctx, camEnds: new Map([["m2", [t]]]) }).shots[4]!;
  expect(at(4.3)).toMatchObject({ endS: 4.2 });
  expect(at(4.3).freezeEndS).toBeGreaterThanOrEqual(0.8);
  expect(at(2.3).endS).toBe(5); // it lets go as the shot starts: the shot is about what comes after
  expect(at(5.2).endS).toBe(5);
});

it("no empty table before the thing appears, no line over another moment", () => {
  const times = new Map([["m2.e1", 0.6], ["m1.e1", 2.5]]);
  const t = tidyDraft(D({ shots: [...good.shots.slice(0, 4), shot("m2", 0.1, 1.3), shot("m2", 2, 5)] }), { ...ctx, times });
  expect([t.shots[4]!.startS, t.shots[4]!.endS]).toEqual([0.35, 1.55]);
  expect(t.shots[0]).toMatchObject({ startS: 0, endS: 3 }); // the event is too far in: a shot of its own
  const bad = D({ lines: [good.lines[0], line("Then he wins one.", 6.5, 2, "attempt", ["m2.e1"]), ...good.lines.slice(2)] });
  expect(checkDraft(bad, { ...ctx, times }).join()).toMatch(/plays over another moment; put it over a shot of m2/);
  expect(checkDraft(D(), { ...ctx, times })).toEqual([]);
});

it("tidyDraft opens with a sound, and keeps one the writer already placed", () => {
  expect(tidyDraft(D(), ctx).sfx).toEqual([{ atS: 0, id: "hit" }, { atS: 13.4, id: "hit" }]);
  const early = [{ atS: 1.2, id: "whoosh" }, { atS: 13.4, id: "boom" }];
  expect(tidyDraft(D({ sfx: early }), ctx).sfx).toEqual(early);
});

it("wording and number helpers", () => {
  expect(bannedIn("You WON'T believe, this")).toEqual(["you wont believe"]);
  expect(bannedIn("Secret throw")).toEqual(["secret"]);
  expect(bannedIn("Secret throw", "SECRET THROW")).toEqual([]);
  expect(bannedIn("He is already there")).toEqual([]);
  expect(numbersIn("1,200 coins, 4.5K wins, level2 and 10 min, 160 m, 3 M")).toEqual(["1200", "4.5k", "2", "10", "160", "3m"]);
  expect(parseNote('0.5s text: a; b; 2.5s Wins: 0 -> 1')).toEqual([{ t: 0.5, text: "text: a; b" }, { t: 2.5, text: "Wins: 0 -> 1" }]);
  expect(parseNote("gameplay")).toEqual([]);
});

describe("planStory", () => {
  it("an untrue note nobody sees does not sink the second draft", async () => {
    const note = { ...pass, pass: false, rejects: [{ rule: 1, line: 'story.goal: "a stone"', fix: "say it otherwise" }] };
    const f = fake(good, note, good, note);
    expect(await planStory(f.cfg, input)).not.toBeNull();
    expect(f.calls).toHaveLength(4);
  });

  it("writer then critic; result is a valid recipe with real clip ids and readable evidence", async () => {
    const f = fake(good, pass);
    const r = (await planStory(f.cfg, input))!;
    expect(parseRecipe(r)).toEqual(r);
    expect(r.shots.map((s) => s.clipId)).toEqual(["uuid-a", "uuid-a", "uuid-c", "uuid-c", "uuid-b", "uuid-b"]);
    expect(r.lines[3]!.evidence).toEqual(["Wins: 0 -> 1"]);
    expect(r.ending.nameTag).toBe("Stone Game");
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0].messages[0].content.filter((b: any) => b.type === "image")).toHaveLength(4);
    expect(f.calls[1].messages[0].content.filter((b: any) => b.type === "image")).toHaveLength(4);
    expect(JSON.stringify(f.calls[1].messages)).not.toContain("recentPremises"); // the critic does not see the writer's task
    expect(f.calls[0].opts.timeout).toBeGreaterThan(100_000);
    // cost: Sonnet writes with little thinking, Haiku judges; both prompts stay cached for an hour (a batch is minutes apart)
    expect([f.calls[0].model, f.calls[0].output_config.effort, f.calls[1].model, f.calls[1].output_config.effort]).toEqual(["claude-sonnet-5-6", "low", "claude-haiku-5-5", "high"]);
    expect(f.calls.flatMap((c: any) => c.system.map((b: any) => b.cache_control.ttl))).toEqual(["1h", "1h", "1h"]);
  });
  it("revises the last draft in the same thread with one writer and one critic call", async () => {
    const f = fake(good, pass, good, pass), thread: any[] = [];
    await planStory(f.cfg, input, { thread });
    expect(await planStory(f.cfg, input, { thread, problems: { final: "One win", list: ["cut off -> move the shot"] } })).not.toBeNull();
    expect(f.calls).toHaveLength(4);
    expect(f.calls[2].messages).toHaveLength(f.calls[0].messages.length + 2);
    expect(f.calls[2].messages[2].content).toContain("cut off -> move the shot");
  });
  it("prompts are byte-stable across games and every system block is cached", async () => {
    const f = fake(good, pass, good, pass);
    await planStory(f.cfg, input);
    await planStory(f.cfg, { ...input, game: { ...input.game, name: "Other" } });
    expect(f.calls[0].system).toEqual(f.calls[2].system);
    expect(f.calls[0].system).toHaveLength(2);
    expect(f.calls[0].system.every((b: any) => b.cache_control)).toBe(true);
    expect(WRITER_SYSTEM).not.toContain("undefined");
  });
  it("with a plan: c facts are evidence, planned text is not, unfilmed shots are named", async () => {
    const storyPlan = { remake: "", premise: "Stone for 777 wins", goal: "g", problem: "p", result: "r", turn: "it sinks", facts: ["The stone costs 40"], shots: [{ what: "the throw", filmed: true }, { what: "the giant", filmed: false }] };
    const moments = input.moments.map((m, i) => (i === 1 ? { ...m, note: "0.0s PLANNED Throw: a 777 splash; 2.5s Wins: 0 -> 1" } : m));
    const d = { ...good, premise: { text: "40 for one stone", evidence: ["c1"] } };
    const f = fake(d, pass);
    const r = (await planStory(f.cfg, { ...input, moments, storyPlan }))!;
    expect(r.hookText).toBe("40 for one stone");
    expect(r.hookEvidence).toEqual(["The stone costs 40"]);
    expect(r.lines[3]!.evidence).toEqual(["Wins: 0 -> 1"]); // m2.e1 is still the first real event
    const log = f.calls[0].messages[0].content[0].text as string;
    expect(log).toContain("c1 from the game's code: The stone costs 40");
    expect(log).toContain("  m2 was filmed for: Throw: a 777 splash");
    expect(log).not.toMatch(/m2\.e\d+ [^\n]*PLANNED/);
    expect(log).toContain("shot 2, NOT filmed: the giant");
    expect(log).toContain("turn: it sinks");
    const planned = fake({ ...good, premise: { text: "A 777 splash", evidence: ["m2.e1"] } }, good, pass);
    await planStory(planned.cfg, { ...input, moments, storyPlan });
    expect(planned.calls[1].messages[2].content).toContain("number 777");
  });
  it("without a plan the recording has no plan block and no c facts", async () => {
    const f = fake(good, pass);
    await planStory(f.cfg, input);
    expect(f.calls[0].messages[0].content[0].text).not.toMatch(/The plan|from the game's code|was filmed for/);
  });
  it("a failed check gets one rewrite that lists the problems", async () => {
    const f = fake(draft, good, pass);
    expect(await planStory(f.cfg, input)).not.toBeNull();
    expect(f.calls[1].messages).toHaveLength(3);
    expect(f.calls[1].messages[2].content).toContain("number 39");
  });
  it("a second taste rejection is accepted, an untrue premise never is", async () => {
    const no = (rule: number) => ({ ...pass, pass: false, rejects: [{ rule, line: good.premise.text, fix: "name the stone" }] });
    const f = fake(good, no(2), good, no(2));
    expect(await planStory(f.cfg, input)).not.toBeNull();
    expect(f.calls[2].messages[2].content).toContain("name the stone");
    expect(await planStory(fake(good, no(1), good, no(1), good, no(1)).cfg, input)).toBeNull();
  });
  it("a planned story whose end is not seen is never accepted", async () => {
    const no = (rule: number) => ({ ...pass, pass: false, rejects: [{ rule, line: good.premise.text, fix: "show the stone" }] });
    const storyPlan = { remake: "", premise: "p", goal: "g", problem: "p", result: "r", turn: "", facts: [], shots: [] };
    const f = fake(good, no(6), good, no(6), good, no(6));
    expect(await planStory(f.cfg, { ...input, storyPlan })).toBeNull();
    expect(f.calls).toHaveLength(6);
    expect(await planStory(fake(good, no(6), good, no(6)).cfg, input)).not.toBeNull(); // without a plan: as before
  });
  it("lines that only describe are dropped instead of accepted with notes", async () => {
    const no = { ...pass, pass: false, rejects: [{ rule: 3, line: "It sinks.", fix: "say something" }] };
    const r = await planStory(fake(good, no, good, no).cfg, input);
    expect(r!.lines.map((l) => l.text)).not.toContain("It sinks.");
    expect(r!.lines).toHaveLength(3);
    const last = { ...pass, pass: false, rejects: [{ rule: 3, line: good.lines[3]!.text, fix: "say something" }] };
    expect((await planStory(fake(good, last, good, last).cfg, input))!.lines).toHaveLength(4); // the result line stays
  });
  it("too few lines left after dropping one buys one more draft, and the kept one is the fallback", async () => {
    const no = { ...pass, pass: false, rejects: [{ rule: 1, line: "It sinks.", fix: "say what the log shows" }] };
    const f = fake(good, no, good, no, good, pass);
    expect((await planStory(f.cfg, input))!.lines).toHaveLength(4);
    expect(f.calls).toHaveLength(6);
    expect((await planStory(fake(good, no, good, no, { ...good, noStory: true }).cfg, input))!.lines).toHaveLength(3);
  });
  it("repairs a line that is too short to read or not proven instead of losing the story", () => {
    const d = { ...good, lines: good.lines.map((l, i) => (i === 1 ? { ...l, text: "He got 987 of them today." } : l)), };
    const four = { ...d, lines: [d.lines[0]!, d.lines[1]!, d.lines[2]!, d.lines[3]!] };
    const r = salvage(four as never, ctx);
    expect(r?.lines.map((l) => l.text)).not.toContain("He got 987 of them today.");
    expect(r && checkDraft(r, ctx)).toEqual([]);
    expect(salvage({ ...good, premise: { text: "He has 987 wins", evidence: ["m1.e1"] } } as never, ctx)).toBeNull();
  });
  it("a clean draft is never written twice, whatever second the critic would leave", async () => {
    const f = fake(good, { ...pass, swipeSecond: 4 });
    expect(await planStory(f.cfg, input)).not.toBeNull();
    expect(f.calls).toHaveLength(2);
  });
  it("shows the six best moments in full and one still of the others", async () => {
    const extra = Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, clipId: `x${i}`, startS: 0, endS: 5, signals: [], score: i / 10 }));
    const f = fake(good, pass);
    await planStory(f.cfg, { ...input, moments: [...input.moments, ...extra], frames: [...input.frames, ...extra.map((m) => ({ momentId: m.id, jpegs: ["1", "2", "3"] }))] });
    const c = f.calls[0].messages[0].content;
    expect(c.filter((b: any) => b.type === "image")).toHaveLength(4 + 3 * 3 + 2);
    expect(JSON.stringify(c)).toContain("m4.f2");
    expect(JSON.stringify(c)).not.toContain("m4.f1");
  });
  it("takes the premise the critic prefers, but only one that passes the checks", async () => {
    const r = await planStory(fake(good, { ...pass, bestPremise: "40 wins. He has one." }).cfg, input);
    expect(r!.hookText).toBe("40 wins. He has one.");
    const lie = { ...good, otherPremises: [{ text: "99 wins", evidence: ["m1.e1"] }] };
    expect((await planStory(fake(lie, { ...pass, bestPremise: "99 wins" }).cfg, input))!.hookText).toBe(good.premise.text);
  });
  it("cameras reach the writer as shots, not as events", async () => {
    const f = fake(good, pass);
    await planStory(f.cfg, { ...input, moments: [{ ...input.moments[0]!, note: "0.0s cam hero; 2.0s cam play hud; 2.5s pressed throw; 4.0s need 40 wins" }, ...input.moments.slice(1)] });
    const log = f.calls[0].messages[0].content[0].text;
    expect(log).toContain("m1 cameras: 0-2 hero, 2-6 play HUD");
    expect(log).toContain("m1.e2 at 4s: need 40 wins");
  });
  it("drops a line the critic calls dead, but never below four lines", async () => {
    const dead = { ...pass, deleteLine: "It sinks." };
    const five = { ...good, lines: [...good.lines.slice(0, 3), line("The stone is not sorry.", 9, 2, "attempt", ["p1"]), good.lines[3]!] };
    expect((await planStory(fake(five, dead).cfg, input))!.lines.map((l) => l.text)).not.toContain("It sinks.");
    expect((await planStory(fake(good, dead).cfg, input))!.lines).toHaveLength(4);
  });
  it("noStory is null without a critic call; experiments need lessons", async () => {
    const f = fake({ ...good, noStory: true, missing: "no result" });
    expect(await planStory(f.cfg, input)).toBeNull();
    expect(f.calls).toHaveLength(1);
    const lessons = [{ text: "people leave at 6 s", evidence: "[]", weight: 1 }];
    const rand = () => 0.1;
    expect((await planStory(fake(good, pass).cfg, { ...input, lessons }, { rand }))!.experimental).toBe(true);
    expect((await planStory(fake(good, pass).cfg, input, { rand }))!.experimental).toBe(false);
    expect((await planStory(fake(good, pass).cfg, { ...input, lessons }, { rand: () => 0.3 }))!.experimental).toBe(false);
  });
  it("a true draft with only taste notes is used when the rewrite cannot be had", async () => {
    const no = { ...pass, pass: false, rejects: [{ rule: 3, line: "It sinks.", fix: "say something" }] };
    const lines = async (...replies: unknown[]) => (await planStory(fake(...replies).cfg, input))?.lines.map((l) => l.text);
    expect(await lines(good, no, { ...good, noStory: "broken" })).toHaveLength(3); // the writer call throws
    expect(await lines(good, no, draft, draft)).toHaveLength(3); // every rewrite fails the checks
    let t = 0;
    expect(await planStory(fake(good, no).cfg, input, { now: () => (t += 70_000) })).not.toBeNull();
  });
  it("stops when the time is up, and when the budget is gone", async () => {
    let t = 0;
    const f = fake(draft, good, pass);
    expect(await planStory(f.cfg, input, { now: () => (t += 110_000) })).toBeNull();
    await expect(planStory({ ...fake(good).cfg, budget: { leftUsd: 0 } }, input)).rejects.toMatchObject({ kind: "budget" });
  });
});
