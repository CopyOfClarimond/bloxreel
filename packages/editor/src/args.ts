import { escapeDrawtext, escapeFilterPath } from "./escape";
import { PUNCH_S } from "./plan";
import type { EditPlan, Profile, Punch, Segment } from "./types";

const FPS = 30;
const ZOOM = 0.08;
const POP_VOLUME = 0.8;
const MUSIC_VOLUME = 0.35;
const WM_TEXT = "FREE PREVIEW · BloxReel";
/** Watermark corner positions (fractions of w/h of the free area), cycled every 2 s. */
const WM_POS: [number, number][] = [[0.05, 0.12], [0.5, 0.3], [0.1, 0.78], [0.5, 0.9]];

const n = (x: number) => x.toFixed(3);

function pulse(p: Pick<Punch, "localS">[]): string {
  return p.map((q) => `between(t,${n(q.localS)},${n(q.localS + PUNCH_S)})*sin(PI*(t-${n(q.localS)})/${PUNCH_S})`).join("+");
}
function videoChain(seg: Segment, i: number, input: number, W: number, H: number, punches: Pick<Punch, "localS">[]): string {
  const f = [
    `setpts=(PTS-STARTPTS)/${seg.speed}`,
    `fps=${FPS}`,
    `scale=${W}:${H}:force_original_aspect_ratio=increase`,
    `crop=${W}:${H}`,
  ];
  if (punches.length) {
    const z = `(1+${ZOOM}*(${pulse(punches)}))`;
    f.push(`scale=w='trunc(${W}*${z}/2)*2':h='trunc(${H}*${z}/2)*2':eval=frame`, `crop=${W}:${H}`);
  }
  f.push("setsar=1", "format=yuv420p");
  return `[${input}:v]${f.join(",")}[v${i}]`;
}

function audioChain(seg: Segment, i: number, input: number): string {
  if (!seg.hasAudio) {
    return `anullsrc=r=44100:cl=stereo,atrim=duration=${n(seg.durS)},asetpts=PTS-STARTPTS[a${i}]`;
  }
  const tempo = seg.speed === 1 ? "" : `,atempo=${seg.speed}`;
  return `[${input}:a]aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS${tempo}[a${i}]`;
}

export function buildFfmpegArgs(plan: EditPlan, outPath: string, profile: Profile): string[] {
  const master = profile === "master";
  const W = master ? 1080 : 540;
  const H = master ? 1920 : 960;
  const k = W / 1080;
  const font = `fontfile=${escapeFilterPath(plan.assets.fontPath)}`;
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"];
  const filters: string[] = [];

  plan.segments.forEach((s, i) => {
    args.push("-ss", n(s.inS), "-t", n(s.outS - s.inS), "-i", s.path);
    const local = plan.punches.filter((p) => p.segIdx === i);
    filters.push(videoChain(s, i, i, W, H, local));
    filters.push(audioChain(s, i, i));
  });
  let next = plan.segments.length;
  const inputs = plan.segments.map((_, i) => `[v${i}][a${i}]`).join("");
  filters.push(`${inputs}concat=n=${plan.segments.length}:v=1:a=1[vc][ac]`);

  // Drawtext chain: captions, end card, watermark.
  const dt: string[] = [];
  const caption = (c: { text: string; startS: number; endS: number }) =>
    `drawtext=${font}:text=${escapeDrawtext(c.text)}:fontsize=${Math.round(110 * k)}:fontcolor=white:borderw=${Math.round(9 * k)}:bordercolor=black:x=(w-text_w)/2:y=h*0.62-text_h/2:enable='between(t,${n(c.startS)},${n(c.endS)})'`;
  plan.captions.forEach((c) => dt.push(caption(c)));
  const ec = plan.endCard;
  const ecWin = `enable='between(t,${n(ec.startS)},${n(ec.endS)})'`;
  dt.push(
    `drawtext=${font}:text=${escapeDrawtext(ec.gameName)}:fontsize=${Math.round(96 * k)}:fontcolor=yellow:borderw=${Math.round(9 * k)}:bordercolor=black:x=(w-text_w)/2:y=h*0.34:${ecWin}`,
    `drawtext=${font}:text=${escapeDrawtext(ec.cta)}:fontsize=${Math.round(64 * k)}:fontcolor=white:borderw=${Math.round(7 * k)}:bordercolor=black:x=(w-text_w)/2:y=h*0.42:${ecWin}`,
  );
  if (!master) {
    const sel = (axis: 0 | 1) =>
      WM_POS.map((p, i) => `if(eq(mod(floor(t/2),4),${i}),${p[axis]}`).join(",") + ",0" + ")".repeat(WM_POS.length);
    const text = plan.watermark?.text ?? WM_TEXT;
    dt.push(
      `drawtext=${font}:text=${escapeDrawtext(text)}:fontsize=${Math.round(60 * k)}:fontcolor=white@0.35:borderw=${Math.max(1, Math.round(4 * k))}:bordercolor=black@0.35:x='(w-text_w)*(${sel(0)})':y='(h-text_h)*(${sel(1)})'`,
    );
    if (plan.watermark?.accountCode) {
      dt.push(
        `drawtext=${font}:text=${escapeDrawtext(plan.watermark.accountCode)}:fontsize=${Math.round(28 * k)}:fontcolor=white@0.25:x=w-text_w-16:y=h-text_h-16`,
      );
    }
  }
  filters.push(`[vc]${dt.join(",")},fps=${FPS},format=yuv420p[vout]`);

  // Audio: game audio, music ducked under it, pop SFX on each punch.
  let mix = "ac";
  const { musicPath, sfxPopPath } = plan.assets;
  if (musicPath) {
    const m = next++;
    args.push("-stream_loop", "-1", "-i", musicPath);
    filters.push(
      `[${mix}]asplit=2[g1][g2]`,
      `[${m}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${MUSIC_VOLUME}[mu]`,
      `[mu][g2]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=400[md]`,
      `[g1][md]amix=inputs=2:duration=first:normalize=0[am]`,
    );
    mix = "am";
  }
  if (sfxPopPath && plan.punches.length) {
    const s = next++;
    const pops = plan.punches.map((p) => p.atS);
    args.push("-i", sfxPopPath);
    filters.push(
      `[${s}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${POP_VOLUME},asplit=${pops.length}${pops.map((_, i) => `[p${i}]`).join("")}`,
      ...pops.map((t, i) => `[p${i}]adelay=${Math.round(t * 1000)}:all=1[d${i}]`),
      `[${mix}]${pops.map((_, i) => `[d${i}]`).join("")}amix=inputs=${pops.length + 1}:duration=first:normalize=0[ap]`,
    );
    mix = "ap";
  }
  filters.push(`[${mix}]loudnorm=I=-14:TP=-1.5:LRA=11,atrim=duration=${n(plan.totalS)}[aout]`);

  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "[vout]", "-map", "[aout]",
    "-t", n(plan.totalS),
    "-c:v", "libx264", "-profile:v", "high", "-crf", master ? "20" : "28", "-preset", "veryfast",
    "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
    "-movflags", "+faststart",
    outPath,
  );
  return args;
}
