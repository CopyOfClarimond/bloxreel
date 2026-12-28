import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkClip, fileOnly, validateOutput } from "../src";

const dir = mkdtempSync(join(tmpdir(), "br-val-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, data: Buffer) => {
  const path = join(dir, name);
  writeFileSync(path, data);
  return path;
};
const ftyp = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(12)]);

describe("a file that is not a video is the file's fault", () => {
  it("no ftyp box, and ftyp with nothing behind it", async () => {
    for (const data of [Buffer.from("not a video at all, sorry"), Buffer.concat([ftyp, Buffer.alloc(200, 7)])]) {
      const path = file("bad.mp4", data);
      expect(await validateOutput(path)).toMatchObject({ ok: false });
      await expect(checkClip(path)).rejects.toThrow(/bad clip/);
    }
  });
  it("a missing ffprobe is not: it throws", async () => {
    process.env.BLOXREEL_FFPROBE = join(dir, "no-such-ffprobe");
    try {
      await expect(validateOutput(file("x.mp4", ftyp))).rejects.toThrow(/ENOENT/);
    } finally {
      delete process.env.BLOXREEL_FFPROBE;
    }
  });
  it("every input reads local files only", () => {
    expect(fileOnly(["-i", "a", "-t", "1", "-i", "b"])).toEqual(["-protocol_whitelist", "file", "-i", "a", "-t", "1", "-protocol_whitelist", "file", "-i", "b"]);
  });
  it("a small clip passes", async () => {
    const path = join(dir, "clip.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=size=64x36:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path]);
    await expect(checkClip(path)).resolves.toMatchObject({ vcodec: "h264" });
  });
});
