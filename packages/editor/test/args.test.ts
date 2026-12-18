import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, planEdit } from "../src";
import { assets, clips, makeRecipe } from "./helpers";

const mk = (extra = {}, wm?: { text: string; accountCode: string }) => planEdit(makeRecipe(), clips, { ...assets, ...extra }, { watermark: wm });
const fc = (a: string[]) => a[a.indexOf("-filter_complex") + 1]!;

describe("buildFfmpegArgs", () => {
  it("master: 1080x1920, crf 20, no watermark", () => {
    const a = buildFfmpegArgs(mk(), "out.mp4", "master");
    const f = fc(a);
    expect(f).toContain("s=1080x1920");
    expect(f).toContain("concat=n=3");
    expect(f).toContain("loudnorm=I=-14");
    expect(f).not.toContain("FREE PREVIEW");
    expect(a[a.indexOf("-crf") + 1]).toBe("20");
    expect(a.at(-1)).toBe("out.mp4");
  });
  it("moves every shot, kicks the picture at a hit and freezes by cloning", () => {
    const f = fc(buildFfmpegArgs(mk(), "o.mp4", "master"));
    expect(f.match(/zoompan=/g)).toHaveLength(3);
    expect(f).toContain("gte(on/30,3.9)*exp(");
    expect(f).toContain("color=white@0.45");
    expect(f).toContain("trim=end_frame=210");
    expect(f).toContain("atempo=2");
  });
  it("uses no filter that a LGPL ffmpeg build lacks", () => {
    const f = fc(buildFfmpegArgs(mk({ musicPath: "m.mp3", sfxDir: "s" }), "o.mp4", "preview"));
    expect(f).not.toMatch(/(^|[\],;])(eq|boxblur|geq|perspective|smartblur|hqdn3d)=/);
  });
  it("preview: 540x960, crf 28, moving watermark and account code", () => {
    const a = buildFfmpegArgs(mk({}, { text: "FREE PREVIEW · BloxReel", accountCode: "AB12CD" }), "o.mp4", "preview");
    const f = fc(a);
    for (const s of ["s=540x960", "FREE PREVIEW", "floor(t/2)", "white@0.35", "white@0.25", "AB12CD"]) expect(f).toContain(s);
    expect(a[a.indexOf("-crf") + 1]).toBe("28");
  });
  it("adds ducked music with a dip, and one input per effect", () => {
    const a = buildFfmpegArgs(mk({ musicPath: "m.mp3", sfxDir: "s" }), "o.mp4", "master");
    expect(a).toEqual(expect.arrayContaining(["m.mp3", "s/tick.wav", "s/hit.wav"]));
    expect(fc(a)).toContain("sidechaincompress");
    expect(fc(a)).toContain("(t-10.5)");
    expect(fc(a)).toContain("adelay=11900:all=1");
    expect(fc(buildFfmpegArgs(mk({ musicPath: "m.mp3" }), "o.mp4", "master"))).not.toContain("adelay");
  });
  it("rolls a counter and escapes its unit", () => {
    const f = fc(buildFfmpegArgs(planEdit(makeRecipe({ counters: [{ label: "SKILL", unit: "m", from: 0, to: 160, atS: 4, durS: 3 }] }), clips, assets), "o.mp4", "master"));
    expect(f).toContain("%{eif");
    expect(f).toContain("0+160*");
  });
  it("stays under the length Windows allows for a command, even for the busiest recipe", () => {
    const long = { a: { ...clips.a!, path: `C:/Users/Some Long Name/AppData/Roaming/com.bloxreel.desktop/work/clips/${"x".repeat(36)}.mp4` } };
    const shots = Array.from({ length: 30 }, (_, i) => ({ clipId: "a", startS: 0, endS: 1, speed: 1 as const, frame: "fill" as const, focus: { x: 0.5, y: 0.5, zoom: 1.2 + i / 1000 } }));
    const lines = Array.from({ length: 8 }, (_, i) => ({ text: "a b c d e f g h i j k l m n", atS: 3 + i * 3, durS: 2.8, role: "goal" as const, evidence: [] }));
    const sfx = Array.from({ length: 24 }, (_, i) => ({ atS: i + 0.5, id: "boom" as const }));
    const p = planEdit(makeRecipe({ shots, lines, sfx, lengthS: 30 }), long, { fontPath: "C:/Users/Some Long Name/AppData/Local/BloxReel/assets/fonts/font.ttf", musicPath: "C:/m.mp3", sfxDir: "C:/Users/Some Long Name/AppData/Local/BloxReel/assets/sfx" });
    const a = buildFfmpegArgs(p, "o.mp4", "master");
    expect(a.join(" ").length).toBeLessThan(32_000);
    expect(fc(a)).toContain("text=a");
  });
  it("silence for a clip without sound", () => {
    const p = planEdit(makeRecipe(), { ...clips, b: { ...clips.b!, hasAudio: false } }, assets);
    expect(fc(buildFfmpegArgs(p, "o.mp4", "master"))).toContain("anullsrc");
  });
});
