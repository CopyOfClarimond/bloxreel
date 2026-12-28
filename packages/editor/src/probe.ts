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

/** Every input of a server ffmpeg or ffprobe is a local file: a crafted one must not make it fetch anything. */
export const fileOnly = (args: string[]): string[] => args.flatMap((a) => (a === "-i" ? ["-protocol_whitelist", "file", a] : [a]));

/** The file itself cannot be read (not a video), unlike a missing tool or a timeout. */
export class UnreadableVideo extends Error {}

export function probe(path: string, timeoutMs = 30_000): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.BLOXREEL_FFPROBE || "ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-protocol_whitelist", "file", path], { timeout: timeoutMs, killSignal: "SIGKILL" });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) {
        const Kind = /invalid data found|moov atom not found|not on whitelist/i.test(err) ? UnreadableVideo : Error;
        return reject(new Kind(`ffprobe failed: ${err.slice(-500)}`));
      }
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
