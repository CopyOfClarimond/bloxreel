import { open } from "node:fs/promises";
import { probe, UnreadableVideo, type ProbeResult } from "./probe";

async function hasFtyp(path: string): Promise<boolean> {
  const fh = await open(path, "r");
  const head = Buffer.alloc(12);
  try {
    await fh.read(head, 0, 12, 0);
  } finally {
    await fh.close();
  }
  return head.subarray(4, 8).toString("latin1") === "ftyp";
}

/** null = the file is at fault (no ftyp box, or ffprobe cannot read it). Anything else that goes wrong throws. */
async function read(path: string): Promise<ProbeResult | string> {
  if (!(await hasFtyp(path))) return "not an MP4 (no ftyp box)";
  try {
    return await probe(path);
  } catch (e) {
    if (e instanceof UnreadableVideo) return "the video cannot be read";
    throw e;
  }
}

/** BACKEND.md §8 step 4: MP4 / H.264 / AAC, 9:16, ≤1080×1920, 12–60 s. */
export async function validateOutput(path: string): Promise<{ ok: boolean; problems: string[]; durationS: number }> {
  const p = await read(path);
  if (typeof p === "string") return { ok: false, problems: [p], durationS: 0 };
  const problems: string[] = [];
  if (!p.format.includes("mp4")) problems.push(`container is ${p.format}`);
  if (p.vcodec !== "h264") problems.push(`video codec is ${p.vcodec || "missing"}`);
  if (p.acodec !== "aac") problems.push(`audio codec is ${p.acodec || "missing"}`);
  if (!p.width || !p.height || Math.abs(p.width / p.height - 9 / 16) > 0.01) problems.push(`not 9:16 (${p.width}x${p.height})`);
  if (p.width > 1080 || p.height > 1920) problems.push(`larger than 1080x1920 (${p.width}x${p.height})`);
  if (p.durationS < 11.9 || p.durationS > 60) problems.push(`duration ${p.durationS.toFixed(1)}s outside 12-60 s`);
  return { ok: problems.length === 0, problems, durationS: p.durationS };
}

/** A clip the server renders from: it came from a user's PC. Any shape the app records (height ≤1080, so wide screens pass). */
export async function checkClip(path: string): Promise<ProbeResult> {
  const p = await read(path);
  if (typeof p === "string") throw new Error(`bad clip: ${p}`);
  if (!p.format.includes("mp4") || p.vcodec !== "h264" || !p.width || !p.height || p.width * p.height > 1920 * 1920 || p.durationS > 120) {
    throw new Error(`bad clip: ${p.format} ${p.vcodec} ${p.width}x${p.height} ${p.durationS.toFixed(1)}s`);
  }
  return p;
}
