import { describe, expect, it } from "vitest";
import { buildFfmpegArgs, planEdit } from "../src";
import { assets, clips, makeRecipe } from "./helpers";

const mk = (extra = {}, wm?: { text: string; accountCode: string }) =>
  planEdit(makeRecipe(), clips, { ...assets, ...extra }, { endCard: true, watermark: wm });
const fc = (a: string[]) => a[a.indexOf("-filter_complex") + 1]!;

describe("buildFfmpegArgs", () => {
  it("master: 1080x1920, crf 20, no watermark", () => {
    const a = buildFfmpegArgs(mk(), "out.mp4", "master");
    const f = fc(a);
    expect(f).toContain("scale=1080:1920");
    expect(f).toContain("concat=n=4");
    expect(f).toContain("drawtext=");
    expect(f).toContain("loudnorm=I=-14");
    expect(f).not.toContain("FREE PREVIEW");
    expect(a[a.indexOf("-crf") + 1]).toBe("20");
    expect(a).toContain("+faststart");
    expect(a.at(-1)).toBe("out.mp4");
  });

  it("preview: 540x960, crf 28, moving watermark and account code", () => {
    const a = buildFfmpegArgs(mk({}, { text: "FREE PREVIEW · BloxReel", accountCode: "AB12CD" }), "o.mp4", "preview");
    const f = fc(a);
    expect(f).toContain("scale=540:960");
    expect(f).toContain("FREE PREVIEW");
    expect(f).toContain("floor(t/2)");
    expect(f).toContain("white@0.35");
    expect(f).toContain("white@0.25");
    expect(f).toContain("AB12CD");
    expect(a[a.indexOf("-crf") + 1]).toBe("28");
  });

  it("adds ducked music and pop sfx inputs when given", () => {
    const a = buildFfmpegArgs(mk({ musicPath: "m.mp3", sfxPopPath: "p.wav" }), "o.mp4", "master");
    expect(a).toContain("m.mp3");
    expect(a).toContain("p.wav");
    expect(fc(a)).toContain("sidechaincompress");
    expect(fc(a)).toContain("adelay=");
  });
});
