import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, planEdit } from "../src";
import { wordGroups } from "../src/plain";
import { clips, makeRecipe } from "./helpers";

const assets = { fontPath: "f.ttf", captionFontPath: "c.ttf", emojiDir: "/e", bubbleDir: "/b" };
const shots = [{ clipId: "a", startS: 0, endS: 7, speed: 1 as const, frame: "fill" as const, focus: { x: 0.5, y: 0.5, zoom: 1.2 } }, { clipId: "b", startS: 0, endS: 7, speed: 1 as const, frame: "fill" as const }];
const base = { lines: [], sfx: [], shots, lengthS: 14 };

describe("videos that look like a player's own post", () => {
  it("clip: one caption for the whole time, the emoji as a picture, no zooms, no grade, no music", () => {
    const p = planEdit(makeRecipe({ ...base, style: "clip", hookText: "bro just wanted to skip a rock 💀" }), clips, assets);
    const cap = p.plain!.captions.filter((c) => c.endS - c.startS > 13);
    expect(cap.map((c) => c.text).join(" ")).toBe("bro just wanted to skip a rock");
    expect(p.plain!.overlays.map((o) => o.path)).toEqual(["/e/1f480.png"]);
    expect(p.segments[0]!.crop.h).toBeLessThan(1104 / 1.15); // the zoom is a fixed crop
    const cmd = buildFfmpegArgs(p, "o.mp4", "master").join(" ");
    expect(cmd).not.toMatch(/zoompan|vibrance|stream_loop/);
  });
  it("skit: a bubble per line that never outlives the shot it points into", () => {
    const voice = [{ text: "My mom said five more minutes.", atS: 5, durS: 4, bubble: { x: 0.98, y: 0.3 } }];
    const p = planEdit(makeRecipe({ ...base, style: "skit", voice }), clips, { ...assets, voice: [{ path: "v.wav", durS: 1.4 }] });
    const box = p.plain!.overlays.find((o) => /b\d+\.png$/.test(o.path))!;
    expect([box.startS, box.endS]).toEqual([5, 7]);
    expect(box.x + box.w).toBeLessThanOrEqual(1080);
    expect(p.plain!.voice).toEqual([{ path: "v.wav", atS: 5 }]);
  });
  it("ends on a flat screen with the name and a button, after the last shot", () => {
    const p = planEdit(makeRecipe({ ...base, style: "clip", hookText: "bro" }), clips, assets);
    expect([p.endCard!.startS, p.totalS]).toEqual([14, 16.2]);
    expect(p.nameTag!.words.map((w) => w.text).join(" ")).toBe("Test Game");
    expect(Math.max(...p.plain!.captions.map((c) => c.endS))).toBeLessThanOrEqual(14);
    expect(buildFfmpegArgs(p, "o.mp4", "master").join(" ")).toContain("[ev][ea]concat=n=3");
    expect(planEdit(makeRecipe({ ...base, style: "clip", hookText: "bro", ending: { nameTag: "" } }), clips, assets).endCard).toBeUndefined();
  });
  it("voice: the words follow each other without a gap and end with the voice", () => {
    const g = wordGroups("You throw a rock. It skips. That's the whole game.", 2, 3);
    expect(g[0]!.startS).toBe(2);
    expect(g.at(-1)!.endS).toBe(5);
    g.slice(1).forEach((x, i) => expect(x.startS).toBeCloseTo(g[i]!.endS));
    expect(g.map((x) => x.text).join(" ")).toBe("You throw a rock It skips That's the whole game");
  });
});
