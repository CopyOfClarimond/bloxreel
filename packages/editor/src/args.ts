import { escapeDrawtext, escapeFilterPath } from "./escape";
import type { SfxId } from "@bloxreel/shared";
import { FPS, STROKE, WIDE } from "./plan";
import type { EditPlan, Profile, Rect, Segment, TextBlock } from "./types";

// Only filters of an LGPL ffmpeg build are used here (the Windows app ships one): no eq, boxblur, geq or perspective.

const MUSIC_VOLUME = 0.55;
/** Footage with the music off is quiet (about -45 dB): lift the game's own steps, hits and pops. */
const GAME_LEVEL = "dynaudnorm=f=250:g=9:p=0.5:m=10";
const DIP_S = 1;
const PUSH_S = 2.2;
const CUT_PUNCH = 0.045; // every cut lands with a tiny zoom, so it can be felt
const SFX_VOLUME: Record<SfxId, number> = { tick: 0.5, pop: 0.55, whoosh: 0.6, ding: 0.6, level: 0.45, bonk: 0.8, thud: 0.95, fail: 0.6, hit: 0.95, boom: 1, riser: 0.5 };
/** Roblox colours survive the crop and the app's compression better with this. */
/** Shadows up a little: night maps and caves stay readable on a phone. */
const GRADE = "curves=all='0/0 0.14/0.22 0.5/0.55 1/1',vibrance=intensity=0.2,unsharp=5:5:0.6:5:5:0";
const WM_TEXT = "FREE PREVIEW · BloxReel";
/** Watermark corner positions (fractions of w/h of the free area), cycled every 2 s. */
const WM_POS: [number, number][] = [[0.05, 0.12], [0.5, 0.3], [0.1, 0.78], [0.5, 0.9]];

const n = (x: number) => x.toFixed(3).replace(/\.?0+$/, "");
/** Windows refuses a command line over 32767 characters, program path included. */
const MAX_COMMAND = 30_000;
const crop = (r: Rect) => `crop=${r.w}:${r.h}:${r.x}:${r.y}`;

/** Crop to size with a push-in, a small punch at the cut, and a zoom kick plus shake at every hit. Done on a 1.5x picture: zoompan moves in whole pixels. */
function frameTo(seg: Segment, W: number, H: number, still: boolean): string {
  if (still) return `${crop(seg.crop)},scale=${W}:${H}:flags=bicubic,setsar=1`;
  const t = `on/${FPS}`;
  const p = `min(${t}/${n(Math.min(PUSH_S, Math.max(seg.durS, 0.5)))},1)`;
  const kick = seg.hits.map((h) => `${n(h.power)}*gte(${t},${n(h.atS)})*exp(-9*max(${t}-${n(h.atS)},0))`).join("+") || "0";
  const zoom = `1.02+${n(seg.zoom.to - 1 + 0.03)}*${p}+${CUT_PUNCH}*exp(-14*${t})${seg.hits.length ? `+${kick}` : ""}`;
  const shake = (wave: number) => (seg.hits.length ? `+iw*.09*sin(${t}*${wave})*(${kick})` : "");
  const at = (f: number, d: "iw" | "ih", wave: number) => `clip(${n(f)}*${d}-${d}/zoom/2${shake(wave)},0,${d}-${d}/zoom)`;
  return `${crop(seg.crop)},scale=${W * 1.5}:${H * 1.5}:flags=bicubic,setsar=1,` +
    `zoompan=z='${zoom}':x='${at(seg.zoom.x, "iw", 71)}':y='${at(seg.zoom.y, "ih", 59)}':d=1:s=${W}x${H}:fps=${FPS}`;
}

function videoChain(seg: Segment, i: number, W: number, H: number, still: boolean): string[] {
  // Clone past the end covers the freeze and a clip that is a frame short; trim then makes the length exact.
  const tail = `tpad=stop_mode=clone:stop_duration=${n(seg.durS)},trim=end_frame=${Math.round(seg.durS * FPS)},setpts=N/${FPS}/TB,format=yuv420p[v${i}]`;
  const head = `[${i}:v]setpts=(PTS-STARTPTS)/${seg.speed},fps=${FPS}`;
  if (!seg.backdrop) return [`${head},${frameTo(seg, W, H, still)},${tail}`];
  const small = Math.round(W / 20) * 2, smallH = Math.round((small * 16) / 18) * 2;
  const fh = Math.round(W / WIDE / 2) * 2, edge = Math.max(2, Math.round((W * 6) / 1080));
  return [
    `${head},split[b${i}][f${i}]`,
    `[b${i}]${crop(seg.backdrop)},scale=${small}:${smallH},gblur=sigma=5,scale=${W}:${H}:flags=bicubic,setsar=1,format=yuv420p,lutyuv=y=16+(val-16)*0.5[bg${i}]`,
    `[f${i}]${frameTo(seg, W, fh, still)},format=yuv420p,drawbox=x=0:y=0:w=iw:h=${edge}:color=black:t=fill,drawbox=x=0:y=ih-${edge}:w=iw:h=${edge}:color=black:t=fill[fg${i}]`,
    `[bg${i}][fg${i}]overlay=0:(H-h)/2,${tail}`,
  ];
}

function audioChain(seg: Segment, i: number): string {
  const len = n(seg.durS);
  if (!seg.hasAudio) return `anullsrc=r=44100:cl=stereo,atrim=duration=${len},asetpts=PTS-STARTPTS[a${i}]`;
  const tempo = seg.speed === 1 ? "" : `,atempo=${seg.speed}`;
  // Tiny fades stop clicks at the cuts.
  return `[${i}:a]aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS${tempo},apad,atrim=duration=${len},` +
    `afade=t=in:d=0.02,afade=t=out:st=${n(Math.max(0, seg.durS - 0.03))}:d=0.03[a${i}]`;
}

/** Every line of a block as one piece: fewer filters, no word-by-word entrance. */
function joinLines(b: TextBlock): TextBlock {
  const rows = new Map<number, TextBlock["words"]>();
  for (const w of b.words) rows.set(w.y, [...(rows.get(w.y) ?? []), w]);
  return { ...b, words: [...rows.values()].map((r) => ({ ...r[0]!, text: r.map((w) => w.text).join(" "), cx: 540, atS: b.startS })) };
}

export function buildFfmpegArgs(plan: EditPlan, outPath: string, profile: Profile): string[] {
  const full = build(plan, outPath, profile, false);
  return full.join(" ").length < MAX_COMMAND ? full : build(plan, outPath, profile, true);
}
function build(plan: EditPlan, outPath: string, profile: Profile, simple: boolean): string[] {
  const master = profile === "master";
  const W = master ? 1080 : 540;
  const H = master ? 1920 : 960;
  const k = W / 1080;
  const font = `fontfile=${escapeFilterPath(plan.assets.fontPath)}`;
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"];
  const filters: string[] = [];

  plan.segments.forEach((s, i) => {
    args.push("-ss", n(s.inS), "-t", n(s.outS - s.inS), "-i", s.path);
    filters.push(...videoChain(s, i, W, H, simple), audioChain(s, i));
  });
  let next = plan.segments.length;
  filters.push(`${plan.segments.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${plan.segments.length}:v=1:a=1[vc][ac]`);

  // A word grows into its own place and never over its neighbours. The shadow sits a little lower, outline included.
  const text = (o: { text: string; cx: number; y: number; size: number; color: string }, from: number, to: number, pop: number): string[] => {
    const size = Math.round(o.size * k), y = (dy: number) => `${Math.round((o.y + dy) * k)}-max_glyph_a`;
    const base = `drawtext=${font}:text=${o.text}:fontsize='max(${size}*(1-${pop}*exp(-18*max(t-${n(from)},0))),4)':x='${Math.round(o.cx * k)}-text_w/2':enable='between(t,${n(from)},${n(to)})':borderw=${Math.max(2, Math.round(size * STROKE))}`;
    return [`${base}:fontcolor=black:y='${y(o.size * 0.075)}'`, `${base}:fontcolor=${o.color}:y='${y(0)}'`];
  };
  const block = (b: TextBlock, pop = 0.4): string[] => (simple ? joinLines(b) : b).words.flatMap((w) => text({ ...w, text: escapeDrawtext(w.text) }, w.atS, b.endS, pop));

  const draw: string[] = plan.flashes.map((t) => `drawbox=x=0:y=0:w=iw:h=ih:color=white@0.45:t=fill:enable='between(t,${n(t)},${n(t + 0.05)})'`);
  // The opening line is whole and nearly full size on frame 1: people decide there, and it is the cover of the post.
  if (plan.hook) draw.push(...block(plan.hook, 0.12));
  for (const c of plan.counters) {
    const p = `clip((t-${n(c.startS)})/${n((c.endS - c.startS) * 0.88)},0,1)`;
    // A measured distance climbs evenly, like the game's own display; other numbers rush and settle.
    const value = `${c.from}+${c.to - c.from}*${c.unit ? p : `(1-pow(1-${p},2))`}`;
    draw.push(...text({ ...c, color: "0xFFD60A", text: `'%{eif\\:round(${value})\\:d}'${c.unit ? escapeDrawtext(` ${c.unit}`).replace(/^ /, "\\ ") : ""}` }, c.startS, c.endS, 0.35));
    if (c.label) draw.push(...text({ ...c.label, text: escapeDrawtext(c.label.text) }, c.startS, c.endS, 0.2));
  }
  for (const b of plan.lines) draw.push(...block(b));
  if (plan.nameTag) draw.push(...block(plan.nameTag, 0.2));
  if (!master) {
    const sel = (axis: 0 | 1) =>
      WM_POS.map((p, i) => `if(eq(mod(floor(t/2),4),${i}),${p[axis]}`).join(",") + ",0" + ")".repeat(WM_POS.length);
    draw.push(
      `drawtext=${font}:text=${escapeDrawtext(plan.watermark?.text ?? WM_TEXT)}:fontsize=${Math.round(60 * k)}:fontcolor=white@0.35:borderw=${Math.max(1, Math.round(4 * k))}:bordercolor=black@0.35:x='(w-text_w)*(${sel(0)})':y='(h-text_h)*(${sel(1)})'`,
    );
    if (plan.watermark?.accountCode) {
      draw.push(`drawtext=${font}:text=${escapeDrawtext(plan.watermark.accountCode)}:fontsize=${Math.round(28 * k)}:fontcolor=white@0.25:x=w-text_w-16:y=h-text_h-16`);
    }
  }
  filters.push(`[vc]${[GRADE, ...draw, "format=yuv420p"].join(",")}[vout]`);

  // Audio: game sound in front, music ducked under it (and gone for a moment before the result), one effect per story event.
  let mix = "ac";
  if (plan.assets.musicPath) {
    const d = plan.musicDipAtS;
    const dip = d === undefined ? "" : `*(1-0.95*clip((t-${n(d)})/0.2,0,1)*clip((${n(d + DIP_S)}-t)/0.12,0,1))`;
    args.push("-stream_loop", "-1", "-ss", n(plan.musicFromS), "-i", plan.assets.musicPath);
    filters.push(
      `[${mix}]${GAME_LEVEL},asplit=2[g1][g2]`,
      `[${next++}:a]aresample=44100,aformat=channel_layouts=stereo,volume='${MUSIC_VOLUME}${dip}':eval=frame,afade=t=out:st=${n(Math.max(0, plan.totalS - 0.4))}:d=0.4[mu]`,
      `[mu][g2]sidechaincompress=threshold=0.08:ratio=4:attack=15:release=250[md]`,
      `[g1][md]amix=inputs=2:duration=first:normalize=0[am]`,
    );
    mix = "am";
  }
  if (plan.sfx.length) {
    plan.sfx.forEach((s, i) => {
      args.push("-i", s.path);
      filters.push(`[${next++}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${SFX_VOLUME[s.id]},adelay=${Math.round(s.atS * 1000)}:all=1[x${i}]`);
    });
    filters.push(`[${mix}]${plan.sfx.map((_, i) => `[x${i}]`).join("")}amix=inputs=${plan.sfx.length + 1}:duration=first:normalize=0[ax]`);
    mix = "ax";
  }
  // The AAC encoder adds up to 3 dB on a sharp hit; this limit and coder keep the finished file under -1 dBTP.
  filters.push(`[${mix}]loudnorm=I=-14:TP=-2:LRA=11,aresample=176400,alimiter=limit=0.65:level=false,aresample=44100,atrim=duration=${n(plan.totalS)}[aout]`);

  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "[vout]", "-map", "[aout]",
    "-t", n(plan.totalS),
    "-c:v", "libx264", "-profile:v", "high", "-crf", master ? "20" : "28", "-preset", "veryfast",
    "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-aac_coder", "fast", "-b:a", "192k", "-ar", "44100",
    "-movflags", "+faststart",
    outPath,
  );
  return args;
}
