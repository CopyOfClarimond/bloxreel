import { describe, expect, it } from "vitest";
import { checkShort, placeVoice, planShort, tidyShort, type ShortDraft } from "../src/short";
import type { CheckCtx } from "../src/check";

const line = (shot: number, offsetS: number, text: string) => ({ shot, offsetS, text, bubbleX: 0.5, bubbleY: 0.3, evidence: ["m1.f1"] });
const draft = (over: Partial<ShortDraft> = {}): ShortDraft => ({
  noVideo: false, missing: "", ideas: [{ style: "skit", opening: "o", question: "q", payoff: "p", sendTo: "mom" }], pick: 0, style: "skit", format: "rare-moment",
  caption: "my mom said five more minutes", captionEvidence: ["m1.f1"], captionLow: false, speaker: "kid",
  shots: [0, 5, 10].map((s) => ({ moment: "m1", startS: s, endS: s + 5, speed: 1, focusX: 0.5, focusY: 0.5, zoom: 1 })),
  voice: [line(0, 0.2, "My mom said five more minutes."), line(1, 0.2, "That was three hours ago."), line(2, 0.2, "Hi dad!")], ...over,
});
const ctx: CheckCtx = { evidence: new Map([["m1.f1", ""], ["p1", "Colossus 1 in 1,000 throws"]]), moments: new Map([["m1", 20]]), recentPremises: [] };

describe("checkShort", () => {
  it("passes a good skit", () => expect(checkShort(tidyShort(draft(), ctx), ctx)).toEqual([]));
  it.each([
    ["odds without proof", { caption: "one throw in 5,000", captionEvidence: ["p1"] }, /5000 is not in its evidence/],
    ["an emoji we have no picture of", { caption: "bro 🦖" }, /one emoji/],
    ["begging", { caption: "wait for it" }, /banned/],
    ["a line that cannot be said in its time", { voice: [line(0, 0, "This is far too long to be said in a second by anybody."), line(0, 1, "Oh no, not again."), line(0, 2, "Hi dad!")] }, /to say but has/],
    ["a style without an engine", { style: "voice" as const }, /cannot be made here/],
  ])("refuses %s", (_n, over, why) => expect(checkShort(tidyShort(draft(over), ctx), ctx, ["clip", "skit"]).join()).toMatch(why));
  it("pushes a line back when the one before it runs over a little", () => {
    const v = placeVoice(draft({ voice: [line(0, 0, "My mom said five more minutes."), line(0, 2, "Hi."), line(1, 0, "Oh no.")] }));
    expect(v[1]!.atS).toBeGreaterThan(2);
    expect(v[1]!.atS).toBeLessThan(2.8);
  });
});

it("planShort: a rejected draft is rewritten, and the voice lands in the recipe", async () => {
  const verdicts = [{ rejects: [{ rule: 4, line: "x", fix: "y" }], swipeSecond: 3, sendTo: "", pass: false }, { rejects: [], swipeSecond: -1, sendTo: "mom", pass: true }];
  let writes = 0;
  const client = { messages: { create: async (p: { model: string }) => ({ stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(p.model.includes("haiku") ? verdicts.shift() : (writes++, draft())) }] }) } };
  const r = await planShort({ client: client as never, log: () => {} }, {
    game: { name: "Game", genre: "", description: "", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap", videoType: "gameplay_highlight",
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 20, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
  });
  expect(writes).toBe(2);
  expect(r).toMatchObject({ style: "skit", lengthS: 15, lines: [], voice: [{ atS: 0.2, bubble: { x: 0.5 } }, { atS: 5.2 }, { atS: 10.2 }] });
});
