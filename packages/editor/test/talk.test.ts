import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, fitTalk, planEdit } from "../src";
import { comicWidth } from "../src/metrics";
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

it("a line said slower than planned starts its shot earlier instead of running on", () => {
  const r = recipe("punch"), shots = r.shots.map((s, i) => (i ? s : { ...s, startS: 1, endS: 2 }));
  const s = fitTalk({ ...r, shots }, clips, [{ durS: 1.4 }, voice[1]!, voice[2]!]).shots[0]!;
  expect(s.startS).toBeCloseTo(0.6); expect(s.endS).toBeCloseTo(2);
});

it("starting early never shows the previous shot's seconds again", () => {
  const r = recipe("punch"), shots = r.shots.map((s, i) => (i === 0 ? { ...s, startS: 1, endS: 2 } : i === 1 ? { ...s, startS: 2.7, endS: 3.2 } : s));
  const [a, b] = fitTalk({ ...r, shots }, clips, [{ durS: 2 }, { durS: 2 }, voice[2]!]).shots;
  expect(a!.endS).toBeCloseTo(2.4);
  expect(b!.startS).toBeCloseTo(a!.endS);
});

describe("planTalk", () => {
  const plan = (look: "punch" | "reveal" | "comic") => planEdit(fitTalk(recipe(look), clips, voice), clips, assets);
  it("lights up each word while it is heard, and the key word in red", () => {
    const c = plan("punch").plain!.captions, free = c.filter((x) => x.text === "FREE");
    expect(free.map((x) => x.color)).toEqual(["white", "0xFF3B30"]);
    expect(plan("punch").endCard).toBeDefined();
  });
  it("keeps a one-word game name inside the frame", () => {
    const name = "SuperMegaObbyTycoonSimulator", r = recipe("comic");
    const c = planEdit(fitTalk({ ...r, ending: { nameTag: name } }, clips, voice), clips, assets).plain!.captions.find((x) => x.text === name)!;
    expect(comicWidth(name, c.size)).toBeLessThanOrEqual(900);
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

describe("the owner's tweaks", () => {
  const keyed = (look: "punch" | "reveal" | "comic") => ({ ...recipe(look), voice: recipe(look).voice!.map((l, i) => (i === 1 ? { ...l, key: "explain" } : l)) });
  const plan = (look: "punch" | "reveal" | "comic", tweaks?: object) => planEdit(fitTalk({ ...keyed(look), ...(tweaks && { tweaks }) }, clips, voice), clips, assets);
  const graph = (p: ReturnType<typeof plan>) => buildFfmpegArgs(p, "o.mp4", "master").join(" ");
  it("change nothing when there are none, or all are the normal ones", () => {
    for (const look of ["punch", "reveal", "comic"] as const) expect(graph(plan(look, { captionSize: "normal", gameSound: "normal", voice: "keep" }))).toBe(graph(plan(look)));
    expect(graph(plan("punch"))).toContain(",volume=0.5[gl]");
  });
  it.each(["punch", "reveal", "comic"] as const)("%s: size, colour and every caption still inside the frame", (look) => {
    const big = plan(look, { captionSize: "big", captionColor: "green" }).plain!.captions, base = plan(look).plain!.captions;
    expect(Math.max(...big.map((c) => c.size))).toBeGreaterThan(Math.max(...base.map((c) => c.size)));
    expect(big.some((c) => c.color === "0x5CFF5C")).toBe(true);
    for (const c of big) { expect(c.cx).toBeGreaterThan(0); expect(c.cx).toBeLessThan(1080); }
    expect(Math.max(...plan(look, { captionSize: "small" }).plain!.captions.map((c) => c.size))).toBeLessThan(Math.max(...base.map((c) => c.size)));
  });
  it("draws no arrow at all when he does not want them", () => {
    const arrows = (tweaks?: object) => plan("punch", tweaks).plain!.overlays!.filter((o) => /arrow|swing/.test(o.path)).length;
    expect([arrows() > 0, arrows({ arrows: "none" })]).toEqual([true, 0]);
  });
  it("turns the game up or down, and can drop the voice but not the words", () => {
    expect(graph(plan("punch", { gameSound: "quiet" }))).toContain(",volume=0.251[gl]");
    expect(graph(plan("punch", { gameSound: "loud" }))).toContain(",volume=0.792[gl]");
    const silent = plan("punch", { voice: "none" }).plain!;
    expect(silent.voice).toEqual([]);
    expect(silent.captions.length).toBeGreaterThan(0);
  });
});
