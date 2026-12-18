// ffmpeg steps of the intros: the still an AI intro starts from, the title of the intro template, and joining either in front of the finished video.
import { spawn } from "node:child_process";
import { escapeDrawtext, escapeFilterPath, probe } from "@bloxreel/editor";

const FPS = 30;
const RISER_S = 1.2; // length of assets/sfx/riser.wav
const n = (x: number) => x.toFixed(3);

function ffmpeg(args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-nostdin", "-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.trim()}`)); });
  });
}

/** One 720x1280 JPEG at atS around the shot's focus point. Not the full height: game menus sit at the edges, and AI video garbles their text. */
export async function grabFrame(clip: string, atS: number, focus: { x: number; y: number }, out: string): Promise<void> {
  const at = (f: number, d: "w" | "h") => `clip(${n(f)}*i${d}-o${d}/2,0,i${d}-o${d})`;
  await ffmpeg(["-ss", n(atS), "-i", clip, "-frames:v", "1",
    "-vf", `crop='min(iw,ih*0.76*9/16)':'min(ih*0.76,iw*16/9)':'${at(focus.x, "w")}':'${at(focus.y, "h")}',scale=720:1280:flags=lanczos,setsar=1`, "-q:v", "3", out], 60_000);
}

/** "[\u{1F389}UPDATE] Pet Hatch Simulator (BETA)" -> ["Pet Hatch", "Simulator"]: no tags or emoji, two lines at most, about as long as each other. */
export function titleLines(name: string): string[] {
  const plain = (s: string) => s.replace(/[^\p{L}\p{N}\s&'!?:.+-]/gu, " ").replace(/\s+/g, " ").trim();
  const words = (plain(name.replace(/\[[^\]]*\]|\([^)]*\)/g, " ")) || plain(name) || "My game").slice(0, 60).trim().split(" ");
  if (words.length === 1 || words.join(" ").length <= 10) return [words.join(" ")];
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
  return cuts.sort((a, b) => Math.max(...a.map((l) => l.length)) - Math.max(...b.map((l) => l.length)))[0]!;
}

/** The intro template: a colour band sweeps in over the video's own blurred opening and the game's name pops on it. Silent, same size as the video. */
export async function makeTitle(a: { video: string; name: string; seconds: number; fontPath: string; out: string }): Promise<void> {
  const { width: w, height: h } = await probe(a.video);
  const lines = titleLines(a.name);
  const size = Math.round(Math.min(w * 0.17, (w * 0.86) / (0.62 * Math.max(...lines.map((l) => l.length))))); // 0.62 = width of an average letter of the font
  const row = size * 1.12, top = h * 0.46 - (row * lines.length) / 2;
  const pad = size * 0.45;
  const edge = Math.round(size * 0.09), bandH = Math.round((row * lines.length + 2 * pad) / 2) * 2;
  const pop = `(1+0.18*exp(-14*max(t-0.14,0))*cos(18*max(t-0.14,0)))`;
  const text = lines.map((l, i) =>
    `drawtext=fontfile=${escapeFilterPath(a.fontPath)}:text=${escapeDrawtext(l)}:fontcolor=white:borderw=${Math.round(size * 0.1)}:bordercolor=black:fontsize='${size}*${pop}':x=(w-text_w)/2:y='${n(top + row * (i + 0.5))}-text_h/2':enable='gte(t,0.14)'`);
  await ffmpeg(["-t", n(a.seconds), "-i", a.video, "-an", "-filter_complex", [[
    `[0:v]fps=${FPS}`, `scale=${Math.round(w / 8) * 2}:${Math.round(h / 8) * 2}`, "gblur=sigma=7", `scale=${w}:${h}:flags=bicubic`, "setsar=1", "format=yuv420p", "lutyuv=y=16+(val-16)*0.6[bg]",
  ].join(","),
    `color=c=0xFFC400:s=${w}x${bandH}:r=${FPS}:d=${n(a.seconds)},drawbox=x=0:y=0:w=iw:h=${edge}:color=black:t=fill,drawbox=x=0:y=ih-${edge}:w=iw:h=${edge}:color=black:t=fill[band]`,
    // fast in, soft stop
    `[bg][band]overlay=x='-w*pow(1-min(t/0.2,1),3)':y=${Math.round(top - pad)}:eof_action=repeat,${text.join(",")}[v]`,
  ].join(";"), "-map", "[v]", "-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-pix_fmt", "yuv420p", a.out], 2 * 60_000);
}

/** A file of assets/sfx and when it plays in the intro. */
export type Sfx = { name: string; atS: number; volume: number };

/** intro + video in the video's own size, 30 fps, H.264/AAC. The clip itself is silent: music and sounds, for an AI intro a riser and a whoosh over the cut. */
export async function joinIntro(a: { intro: string; introS: number; video: string; sfxDir: string; musicPath?: string; out: string; sfx?: [Sfx, Sfx] }): Promise<void> {
  const { width: w, height: h } = await probe(a.video);
  const len = n(a.introS);
  const [s1, s2]: [Sfx, Sfx] = a.sfx ?? [{ name: "riser", atS: a.introS - RISER_S, volume: 0.9 }, { name: "whoosh", atS: a.introS - 0.25, volume: 0.6 }];
  const snd = "aresample=44100,aformat=channel_layouts=stereo";
  await ffmpeg([
    "-i", a.intro, "-i", a.video, "-i", `${a.sfxDir}/${s1.name}.wav`, "-i", `${a.sfxDir}/${s2.name}.wav`, ...(a.musicPath ? ["-i", a.musicPath] : []),
    "-filter_complex", [
      `[0:v]fps=${FPS},scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},setsar=1,tpad=stop_mode=clone:stop_duration=${len},trim=end_frame=${Math.round(a.introS * FPS)},setpts=N/${FPS}/TB,format=yuv420p[v0]`,
      `[1:v]fps=${FPS},setsar=1,setpts=PTS-STARTPTS,format=yuv420p[v1]`,
      a.musicPath
        ? `[4:a]${snd},volume=1,apad,atrim=duration=${len},asetpts=PTS-STARTPTS,afade=t=in:d=0.3,afade=t=out:st=${n(a.introS - 0.15)}:d=0.15[a0]`
        : `anullsrc=r=44100:cl=stereo,atrim=duration=${len}[a0]`,
      `[1:a]${snd},asetpts=PTS-STARTPTS[a1]`,
      `[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][ac]`,
      `[2:a]${snd},volume=${s1.volume},adelay=${Math.round(s1.atS * 1000)}:all=1[ri]`,
      `[3:a]${snd},volume=${s2.volume},adelay=${Math.round(s2.atS * 1000)}:all=1[wh]`,
      `[ac][ri][wh]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.84:level=false[a]`,
    ].join(";"),
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-profile:v", "high", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-movflags", "+faststart", a.out,
  ], 8 * 60_000);
}
