import { describe, expect, it } from "vitest";
import type { CheckCtx } from "../src/check";
import { checkTalk, planTalk, tidyTalk, type TalkDraft } from "../src/talk";
import { TALK_SYSTEM } from "../src/prompts/talk";

const beat = (text: string, i: number, over: Partial<TalkDraft["beats"][number]> = {}): TalkDraft["beats"][number] =>
  ({ text, moment: "m1", startS: i * 3, focusX: 0.5, focusY: 0.5, zoom: 1, key: "", arrow: false, arrowX: 0.5, arrowY: 0.5, evidence: ["m1.f1"], ...over });
const talk = ["If you're a fan of calm games,", "where there's pets,", "eggs,", "and secret powers,", "you'll fall in love with this.", "Because in this game", "all you do is throw a stone.", "But every throw has a secret chance", "to turn into something else.", "1 in 100, a demon takes over.", "1 in 1,000, a giant throws it for you.", "So save this video so you won't forget,", "but here's the game name,", "and follow for more."];
const draft = (over: Partial<TalkDraft> = {}): TalkDraft => ({
  noVideo: false, missing: "", angles: [{ shape: "friend", look: "reveal", viewer: "calm players", promise: "p", opening: "o" }], pick: 0, look: "reveal", shape: "friend", format: "rare-moment", title: "a calm game with a secret",
  beats: talk.map((t, i) => beat(t, i, /\d/.test(t) ? { evidence: ["p1"] } : {})), cover: 9, ...over,
});
const ctx: CheckCtx = { evidence: new Map([["m1.f1", ""], ["p1", "Kakusei 1 in 100 throws, Colossus 1 in 1,000 throws"]]), moments: new Map([["m1", 60]]), recentPremises: [] };
const check = (over: Partial<TalkDraft> = {}) => checkTalk(tidyTalk(draft(over), ctx), ctx, "+1 Stone Skipping").join("; ");
const change = (i: number, over: Partial<TalkDraft["beats"][number]>) => ({ beats: draft().beats.map((b, k) => (k === i ? { ...b, ...over } : b)) });

describe("checkTalk", () => {
  it("passes a good talk", () => expect(check()).toBe(""));
  it.each([
    ["odds without proof", change(9, { text: "1 in 5,000, a demon takes over." }), /5000 is not in its evidence/],
    ["the name in a look that uncovers it", change(12, { text: "it is called +1 Stone Skipping," }), /never say/],
    ["the same seconds twice", change(5, { startS: 12.2 }), /same seconds/],
    ["a beat that needs two pictures", change(6, { text: "all you ever do in here is take one single stone and throw it very far away." }), /too long for one picture/],
    ["a comic talk that does not end on the name", { look: "comic" as const }, /last beat is/],
  ])("refuses %s", (_n, over, why) => expect(check(over)).toMatch(why));
  it("refuses the same shape twice, but not friend, and not when no last shape is given", () => {
    const d = (shape: TalkDraft["shape"], last?: TalkDraft["shape"]) => checkTalk(tidyTalk(draft({ shape }), ctx), ctx, "+1 Stone Skipping", undefined, last).join("; ");
    expect(d("rule", "rule")).toMatch(/had this shape/);
    expect(d("rule", "whatif")).toBe("");
    expect(d("rule")).toBe("");
    expect(d("friend", "friend")).toBe("");
  });
  it("wants three counted things in missed and three moments in a ranking", () => {
    expect(check({ shape: "missed" })).toMatch(/count each one/);
    const beats = draft().beats.map((b, i) => ({ ...b, text: ({ 2: "First, eggs,", 3: "TWO: secret powers,", 6: "and third, a stone." } as Record<number, string>)[i] ?? b.text }));
    expect(check({ shape: "missed", beats })).toBe("");
    expect(check({ shape: "ranking" })).toMatch(/3 different moments/);
  });
  it("keeps arrows only in punch, three at most", () => {
    const beats = draft().beats.map((b) => ({ ...b, arrow: true }));
    expect(tidyTalk(draft({ look: "punch", beats }), ctx).beats.map((b) => b.arrow)).toEqual(beats.map((_, i) => i < 3));
    expect(tidyTalk(draft({ beats }), ctx).beats.some((b) => b.arrow)).toBe(false);
  });
  it("says big round numbers in words, and they still match their proof", () => {
    const c: CheckCtx = { ...ctx, evidence: new Map([["m1.f1", "x"], ["p1", "Diamond Trail 250000000000000 wins, 1,500,000 coins, 1 in 100"]]) };
    const t = (text: string) => tidyTalk(draft(change(9, { text, key: text.split(" ")[2]! })), c);
    expect(t("It costs 250,000,000,000,000 wins!").beats[9]).toMatchObject({ text: "It costs 250 trillion wins!", key: "250 trillion" });
    expect(t("It costs 1500000 coins!").beats[9]!.text).toBe("It costs 1.5 million coins!");
    for (const text of ["It costs 1000000m now!", "It costs 1,000,000M now!"]) expect(t(text).beats[9]!.text).toBe(text);
    expect(t("It costs 1,234,567 or 10,000!").beats[9]!.text).toBe("It costs 1,234,567 or 10,000!");
    const loose = (text: string) => checkTalk(t(text), c, "+1 Stone Skipping").join("; ").includes("trillion wins!\": the number");
    expect([loose("It costs 250,000,000,000,000 wins!"), loose("It costs 260 trillion wins!")]).toEqual([false, true]);
  });
  it("drops a key word that is not said and starts early enough to have a picture", () => {
    const d = tidyTalk(draft(change(0, { key: "pets", startS: 59.9 })), ctx);
    expect(d.beats[0]).toMatchObject({ key: "" });
    expect(d.beats[0]!.startS).toBeLessThan(58.6);
  });
});

it("planTalk: a new version may keep the shape, a new video may not", async () => {
  const reply = (p: { model: string }) => ({ stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(p.model.includes("haiku") ? { rejects: [], swipeSecond: -1, sendTo: "me", pass: true } : draft({ shape: "rule" })) }] });
  const brain = { client: { messages: { create: async (p: { model: string }) => reply(p) } } as never, log: () => {} };
  const input = {
    game: { name: "+1 Stone Skipping", genre: "", description: "Kakusei 1 in 100 throws, Colossus 1 in 1,000 throws", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap" as const, videoType: "gameplay_highlight" as const, recentShapes: ["rule" as const],
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 60, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
  };
  expect(await planTalk(brain, input)).toBeNull();
  expect(await planTalk(brain, { ...input, previous: { title: "old", beats: [], shape: "rule" } })).toMatchObject({ shape: "rule" });
});

it("planTalk: one shot per spoken beat, on one clock", async () => {
  const client = { messages: { create: async (p: { model: string }) => ({ stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(p.model.includes("haiku") ? { rejects: [], swipeSecond: -1, sendTo: "me", pass: true } : draft()) }] }) } };
  const r = (await planTalk({ client: client as never, log: () => {} }, {
    game: { name: "+1 Stone Skipping", genre: "", description: "Kakusei 1 in 100 throws, Colossus 1 in 1,000 throws", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap", videoType: "gameplay_highlight",
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 60, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
  }))!;
  expect(r).toMatchObject({ style: "talk", look: "reveal", shape: "friend", cover: 9 });
  expect(r.shots).toHaveLength(r.voice!.length);
  expect(r.voice![1]!.atS).toBeCloseTo(r.shots[0]!.endS - r.shots[0]!.startS, 1);
});

it("planTalk: a name the video's fonts cannot write gets a told story, not a talk", async () => {
  const systems: string[] = [];
  const client = { messages: { create: async (p: unknown) => { systems.push(JSON.stringify((p as { system: unknown }).system)); throw new Error("stop"); } } };
  await planTalk({ client: client as never, log: () => {} }, {
    game: { name: "\u{1F3AE}\u{1F409}", genre: "", description: "", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap", videoType: "gameplay_highlight",
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 60, signals: [] }], frames: [],
  }).catch(() => null);
  expect(systems.length).toBeGreaterThan(0);
  expect(systems[0]).not.toContain(JSON.stringify(TALK_SYSTEM.slice(0, 80)).slice(1, -1));
});

it("planTalk: the critic knows what the owner asked for", async () => {
  const seen: string[] = [];
  const client = { messages: { create: async (p: { model: string }) => {
    const critic = p.model.includes("haiku");
    if (critic) seen.push(JSON.stringify(p));
    return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(critic ? { rejects: [], swipeSecond: -1, sendTo: "me", pass: true } : draft()) }] };
  } } };
  const input = {
    game: { name: "+1 Stone Skipping", genre: "", description: "Kakusei 1 in 100 throws, Colossus 1 in 1,000 throws", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap" as const, videoType: "gameplay_highlight" as const,
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 60, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
  };
  await planTalk({ client: client as never, log: () => {} }, input);
  await planTalk({ client: client as never, log: () => {} }, { ...input, ownerWishes: ["start with the time stop"] });
  expect(seen.map((s) => s.includes("start with the time stop"))).toEqual([false, true]);
});
