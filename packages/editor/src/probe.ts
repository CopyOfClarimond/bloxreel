import { spawn } from "node:child_process";

export type ProbeResult = {
  durationS: number; width: number; height: number; fps: number; vcodec: string; acodec: string;
  /** ffprobe container name, e.g. "mov,mp4,m4a,3gp,3g2,mj2". */
  format: string;
};

type FfStream = { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string };

function fraction(s: string | undefined): number {
  const [a, b] = (s ?? "0/1").split("/").map(Number);
  return b ? a! / b : 0;
}

export function probe(path: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]);
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffprobe failed: ${err.slice(-500)}`));
      try {
        const j = JSON.parse(out) as { streams?: FfStream[]; format?: { duration?: string; format_name?: string } };
        const v = j.streams?.find((s) => s.codec_type === "video");
        const a = j.streams?.find((s) => s.codec_type === "audio");
        resolve({
          durationS: Number(j.format?.duration ?? 0),
          width: v?.width ?? 0,
          height: v?.height ?? 0,
          fps: fraction(v?.avg_frame_rate),
          vcodec: v?.codec_name ?? "",
          acodec: a?.codec_name ?? "",
          format: j.format?.format_name ?? "",
        });
      } catch (e) {
        reject(e);
      }
    });
  });
}
