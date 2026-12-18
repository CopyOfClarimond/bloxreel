import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { editorAssets } from "../src/deps.real";

const repoAssetsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../assets");

describe("editorAssets", () => {
  it("finds font, the track and the sfx folder", () => {
    const a = editorAssets("hype-1", [repoAssetsDir]);
    expect(a.fontPath).toMatch(/font\.ttf$/);
    expect(a.musicPath).toMatch(/hype-1\.mp3$/);
    expect(a.sfxDir).toMatch(/sfx$/);
  });
  it("no music for an unknown track id", () => expect(editorAssets("auto", [repoAssetsDir]).musicPath).toBeUndefined());
  it("throws when no folder has the font", () => expect(() => editorAssets("x", ["/nope"])).toThrow());
});
