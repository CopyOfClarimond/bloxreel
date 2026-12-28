import { describe, expect, it } from "vitest";
import { badWords, EMOJI } from "@bloxreel/shared";
import { createBrain } from "../src/index";
import { saysAny } from "../src/check";
import { IDEAS_SHAPE } from "../src/prompts/ideas";
import { PLAN_SYSTEM } from "../src/prompts/plan";
import { POOL, POOL_CLIP, POOL_IDS, POOL_NAMES, POOL_PLAN, POOL_TALK } from "../src/prompts/pool";
import { SHORT_BANNED, SHORT_SYSTEM } from "../src/prompts/short";
import { TALK_BANNED, TALK_SYSTEM } from "../src/prompts/talk";

describe("pool", () => {
  it("ids are short, unique, and every prompt holds its cards", () => {
    expect(POOL_IDS.every((id) => /^[a-z0-9-]{1,40}$/.test(id))).toBe(true);
    expect(new Set(POOL_IDS).size).toBe(POOL_IDS.length);
    for (const c of POOL) {
      for (const list of [POOL_PLAN, c.as === "talk" ? POOL_TALK : POOL_CLIP]) expect(list).toMatch(new RegExp(`- ${c.id}[ .]`));
      expect(POOL_NAMES).toContain(`${c.id} (`);
    }
    expect(PLAN_SYSTEM).toContain(POOL_PLAN);
    expect(TALK_SYSTEM).toContain(POOL_TALK);
    expect(SHORT_SYSTEM).toContain(POOL_CLIP);
    expect(IDEAS_SHAPE).toContain(POOL_NAMES);
  });
  it("the code checks accept every card's opening words", () => {
    for (const c of POOL) {
      expect([c.id, badWords(c.opening), saysAny(c.opening.replace("and the last one", "and"), c.as === "talk" ? TALK_BANNED : SHORT_BANNED)]).toEqual([c.id, null, []]);
      if (c.as === "clip") for (const e of c.opening.match(/\p{Extended_Pictographic}/gu) ?? []) expect(EMOJI).toContain(e);
    }
  });
});

describe("planVideo", () => {
  const input = (remake?: string) => ({
    game: { name: "Game", genre: "", description: "", mechanics: [], currencies: [], rarityWords: [] }, lessons: [], recentPremises: [], plan: "cheap" as const, videoType: "gameplay_highlight" as const,
    moments: [{ id: "a", clipId: "11111111-1111-4111-8111-111111111111", startS: 0, endS: 20, signals: [] }], frames: [{ momentId: "a", jpegs: ["/9j/"], atS: [0] }],
    ...(remake && { storyPlan: { remake, premise: "p", goal: "g", problem: "p", result: "r", turn: "", facts: [], shots: [] } }),
  });
  /** The writers asked, in order; `fail` throws for the clip writer. */
  async function asked(remake: string | undefined, canSpeak: boolean, fail = false) {
    const seen: string[] = [];
    const client = { messages: { create: async (p: { system: unknown }) => {
      const s = JSON.stringify(p.system), is = (t: string) => s.includes(JSON.stringify(t.slice(0, 80)).slice(1, -1));
      const who = is(SHORT_SYSTEM) ? "short" : is(TALK_SYSTEM) ? "talk" : "story";
      seen.push(who);
      if (who === "short" && fail) throw new Error("down");
      // Every writer says the footage carries nothing.
      const draft = { noVideo: true, noStory: true, missing: "x", ideas: [], pick: 0, style: "clip", format: "rare-moment", caption: "", captionEvidence: [], captionLow: false, speaker: "kid", shots: [], voice: [], angles: [], look: "punch", shape: "friend", title: "", beats: [], cover: 0, story: { goal: "", obstacle: "", result: "" }, premise: { text: "", evidence: [] }, lines: [], resultAtS: 0, dipAtS: 0, sfx: [], otherPremises: [], counters: [], energy: "low" };
      return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify(draft) }] };
    } } };
    await createBrain({ client: client as never, log: () => {} }).planVideo(input(remake), canSpeak);
    return [...new Set(seen)];
  }
  it.each([
    ["a clip card", "btw", true, false, ["short", "talk"]],
    ["a clip card whose writer fails", "btw", true, true, ["short", "talk"]],
    ["a talk card", "rage", true, false, ["talk"]],
    ["no card", undefined, true, false, ["talk"]],
    ["no card, no voice", undefined, false, false, ["story"]],
  ])("%s", async (_n, remake, canSpeak, fail, who) => expect(await asked(remake, canSpeak, fail)).toEqual(who));
});
