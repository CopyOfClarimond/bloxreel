import { spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { buildFfmpegArgs } from "./args";
import { fileOnly } from "./probe";
import type { EditPlan, Profile } from "./types";

export type RenderOpts = { signal?: AbortSignal; onProgress?: (p: number) => void; timeoutMs?: number };

export function render(plan: EditPlan, outPath: string, profile: Profile, opts: RenderOpts = {}): Promise<void> {
  const { signal, onProgress, timeoutMs = 6 * 60_000 } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("render aborted"));
    const args = fileOnly(buildFfmpegArgs({ ...plan, sfx: plan.sfx.filter((s) => existsSync(s.path)) }, outPath, profile));
    // A long graph goes through a file beside the video. Windows refuses a line over 32,767 letters and Linux one text over 131,071.
    // The option changed its name in ffmpeg 7; our render server has 5.1.
    const graph = args.indexOf("-filter_complex"), win = process.platform === "win32", graphFile = args.join(" ").length > (win ? 30_000 : 120_000) ? `${outPath}.graph` : undefined;
    if (graphFile) {
      writeFileSync(graphFile, args[graph + 1]!);
      args.splice(graph, 2, win ? "-/filter_complex" : "-filter_complex_script", graphFile);
    }
    const tidy = () => { if (graphFile) rmSync(graphFile, { force: true }); };
    const child = spawn(process.env.BLOXREEL_FFMPEG || "ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, killSignal: "SIGKILL" });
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
      tidy();
      signal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.on("close", (code) => {
      tidy();
      signal?.removeEventListener("abort", onAbort);
      if (aborted) return reject(new Error("render aborted"));
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
      onProgress?.(1);
      resolve();
    });
  });
}
