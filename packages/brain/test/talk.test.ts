import { describe, expect, it } from "vitest";
import type { CheckCtx } from "../src/check";
import { checkTalk, planTalk, tidyTalk, type TalkDraft } from "../src/talk";

const beat = (text: string, i: number, over: Partial<TalkDraft["beats"][number]> = {}): TalkDraft["beats"][number] =>
  ({ text, moment: "m1", startS: i * 3, focusX: 0.5, focusY: 0.5, zoom: 1, key: "", arrow: false, arrowX: 0.5, arrowY: 0.5, evidence: ["m1.f1"], ...over });
const talk = ["If you're a fan of calm games,", "where there's pets,", "eggs,", "and secret powers,", "you'll fall in love with this.", "Because in this game", "all you do is throw a stone.", "But every throw has a secret chance", "to turn into something else.", "1 in 100, a demon takes over.", "1 in 1,000, a giant throws it for you.", "So save this video so you won't forget,", "but here's the game name,", "and follow for more."];
const draft = (over: Partial<TalkDraft> = {}): TalkDraft => ({
  noVideo: false, missing: "", angles: [{ look: "reveal", viewer: "calm players", promise: "p", opening: "o" }], pick: 0, look: "reveal", format: "rare-moment", title: "a calm game with a secret",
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
  it("keeps arrows only in punch, three at most", () => {
    const beats = draft().beats.map((b) => ({ ...b, arrow: true }));
    expect(tidyTalk(draft({ look: "punch", beats }), ctx).beats.map((b) => b.arrow)).toEqual(beats.map((_, i) => i < 3));
    expect(tidyTalk(draft({ beats }), ctx).beats.some((b) => b.arrow)).toBe(false);
  });
  it("drops a key word that is not said and starts early enough to have a picture", () => {
    const d = tidyTalk(draft(change(0, { key: "pets", startS: 59.9 })), ctx);
    expect(d.beats[0]).toMatchObject({ key: "" });
    expect(d.beats[0]!.startS).toBeLessThan(58.6);
  });
});

it("planTalk: one shot per spoken beat, on one clock", async () => {
  const client = { messages: { create: async (p: { model: string }) => ({ stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(p.model.includes("haiku") ? { rejects: [], swipeSecond: -1, sendTo: "me", pass: true } : draft()) }] }) } };
  const r = (await planTalk({ client: client as never, log: () => {} }, {
    game: { name: "+1 Stone Skipping", genre: "", description: "Kakusei 1 in 100 throws, Colossus 1 in 1,000 throws", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap", videoType: "gameplay_highlight",
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 60, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
  }))!;
  expect(r).toMatchObject({ style: "talk", look: "reveal", cover: 9 });
  expect(r.shots).toHaveLength(r.voice!.length);
  expect(r.voice![1]!.atS).toBeCloseTo(r.shots[0]!.endS - r.shots[0]!.startS, 1);
});
