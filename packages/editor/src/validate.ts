import { open } from "node:fs/promises";
import { probe } from "./probe";

/** BACKEND.md §8 step 4: MP4 / H.264 / AAC, 9:16, ≤1080×1920, 12–60 s. */
export async function validateOutput(path: string): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  const fh = await open(path, "r");
  const head = Buffer.alloc(12);
  try {
    await fh.read(head, 0, 12, 0);
  } finally {
    await fh.close();
  }
  if (head.subarray(4, 8).toString("latin1") !== "ftyp") problems.push("not an MP4 (no ftyp box)");

  const p = await probe(path);
  if (!p.format.includes("mp4")) problems.push(`container is ${p.format}`);
  if (p.vcodec !== "h264") problems.push(`video codec is ${p.vcodec || "missing"}`);
  if (p.acodec !== "aac") problems.push(`audio codec is ${p.acodec || "missing"}`);
  if (!p.width || !p.height || Math.abs(p.width / p.height - 9 / 16) > 0.01) problems.push(`not 9:16 (${p.width}x${p.height})`);
  if (p.width > 1080 || p.height > 1920) problems.push(`larger than 1080x1920 (${p.width}x${p.height})`);
  if (p.durationS < 11.9 || p.durationS > 60) problems.push(`duration ${p.durationS.toFixed(1)}s outside 12-60 s`);
  return { ok: problems.length === 0, problems };
}
