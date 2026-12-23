import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, fitTalk, planEdit } from "../src";
import { saidWords } from "../src/talk";
import { clips, makeRecipe } from "./helpers";

const text = ["You can get this for free.", "Let me explain.", "It is +1 Test!"];
const recipe = (look: "punch" | "reveal" | "comic") => makeRecipe({
  style: "talk", look, cover: 1, hookText: "you can get this for free", lines: [], sfx: [], lengthS: 12, ending: { nameTag: "+1 Test" },
  shots: [{ clipId: "a", startS: 1, endS: 5, speed: 1, frame: "fill" }, { clipId: "a", startS: 5, endS: 9, speed: 1, frame: "fill" }, { clipId: "b", startS: 0, endS: 4, speed: 1, frame: "fill" }],
  voice: text.map((t, i) => ({ text: t, atS: i * 4, durS: 4, ...(i === 0 ? { key: "free", arrow: { x: 0.8, y: 0.4 } } : {}) })),
});
const voice = [{ path: "v.wav", durS: 3.21 }, { path: "v.wav", durS: 2.4 }, { path: "v.wav", durS: 6.1 }];
const assets = { fontPath: "f.ttf", captionFontPath: "c.ttf", comicFontPath: "k.ttf", talkDir: "/t", voice };

describe("fitTalk", () => {
  const r = fitTalk(recipe("punch"), clips, voice);
  it("cuts on the voice", () => {
    expect(r.voice!.map((l) => l.atS)).toEqual([0, 3.21, 3.21 + 2.4]);
    const cuts = r.shots.reduce<number[]>((t, s) => [...t, t.at(-1)! + s.endS - s.startS], [0]);
    r.voice!.forEach((l, i) => expect(Math.abs(cuts[i]! - l.atS)).toBeLessThan(0.02));
  });
  it("lets an action that goes on over two lines go on without a jump", () => expect(r.shots[1]!.startS).toBeCloseTo(r.shots[0]!.endS));
});

describe("planTalk", () => {
  const plan = (look: "punch" | "reveal" | "comic") => planEdit(fitTalk(recipe(look), clips, voice), clips, assets);
  it("lights up each word while it is heard, and the key word in red", () => {
    const c = plan("punch").plain!.captions, free = c.filter((x) => x.text === "FREE");
    expect(free.map((x) => x.color)).toEqual(["white", "0xFF3B30"]);
    expect(plan("punch").endCard).toBeDefined();
  });
  it("uncovers the name until the last word and adds no end card", () => {
    const p = plan("reveal");
    expect(p.plain!.tag).toMatchObject({ name: "+1 Test", endS: p.totalS });
    expect(p.endCard).toBeUndefined();
  });
  it("shows the title first and the name card on the name", () => {
    const p = plan("comic"), cards = p.plain!.cards!;
    expect(cards).toHaveLength(2);
    expect(cards[1]!.startS).toBeGreaterThan(5.6);
    expect(p.plain!.captions.filter((c) => c.startS === 0)).toHaveLength(6);
  });
  it.each(["punch", "reveal", "comic"] as const)("%s builds one graph with every input in its place", (look) => {
    const args = buildFfmpegArgs(plan(look), "o.mp4", "master"), graph = args[args.indexOf("-filter_complex") + 1]!;
    const inputs = args.filter((x) => x === "-i").length, used = new Set([...graph.matchAll(/\[(\d+):[av]\]/g)].map((m) => Number(m[1])));
    expect([...used].sort((a, b) => a - b)).toEqual(Array.from({ length: inputs }, (_, i) => i));
  });
  it("spreads the words over the line when nobody measured them", () => {
    const w = saidWords(recipe("punch"), undefined);
    expect(w[0]!.startS).toBe(0);
    expect(w.filter((x) => x.line === 0).at(-1)!.endS).toBeCloseTo(4);
  });
});

it("a clip shorter than its words holds its last picture instead of failing the video", () => {
  const r = fitTalk({ shots: [{ clipId: "a", startS: 1, endS: 4, frame: "fill", speed: 1 }], voice: [{ text: "x", atS: 0, durS: 3 }] } as never, { a: { path: "a", durationS: 2, width: 9, height: 16, fps: 30, hasAudio: false } } as never, [{ durS: 3 }]);
  expect(r.shots[0]).toMatchObject({ startS: 0, endS: 2 });
  expect(r.shots[0]!.freezeEndS).toBeCloseTo(1 + 0.6, 1);
});
