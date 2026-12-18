import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { buildFfmpegArgs } from "./args";
import type { EditPlan, Profile } from "./types";

export type RenderOpts = { signal?: AbortSignal; onProgress?: (p: number) => void };

export function render(plan: EditPlan, outPath: string, profile: Profile, opts: RenderOpts = {}): Promise<void> {
  const { signal, onProgress } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("render aborted"));
    const child = spawn("ffmpeg", buildFfmpegArgs({ ...plan, sfx: plan.sfx.filter((s) => existsSync(s.path)) }, outPath, profile), { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let buf = "";
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      child.kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const l of lines) {
        const m = /^out_time_us=(\d+)/.exec(l);
        if (m) onProgress?.(Math.min(1, Number(m[1]) / 1e6 / plan.totalS));
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    child.on("error", (e) => {
      signal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (aborted) return reject(new Error("render aborted"));
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
      onProgress?.(1);
      resolve();
    });
  });
}
