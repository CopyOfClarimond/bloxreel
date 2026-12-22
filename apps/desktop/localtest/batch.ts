// A week of videos from recordings already on this computer: npm run weekly -- week.json
// Claude runs through the Claude Code installed here; finished videos and the state land in <videos>/BloxReel/<batch>/.
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { BrainError, createBrain, GameProfileSchema, judgeVideo, watchFootage, WRITER_MODEL, type BrainClient, type CaptionSet, type Lesson, type MomentCandidate, type WatchedEvent } from "@bloxreel/brain";
import { buildMoments } from "@bloxreel/director/src/moments";
import { planEdit, probe, render, validateOutput, type ClipInfo } from "@bloxreel/editor";
import { type MomentSignal, type Recipe } from "@bloxreel/shared";
import tracks from "../../../assets/music/manifest.json";
import { cliClient, isLimitError, isLoginError } from "./claude-cli";

const NAME = z.string().regex(/^[a-z0-9-]{1,40}$/, "use 1-40 small letters, digits or dashes");
const Crop = z.number().min(0).max(0.45).optional();
const Source = z.object({ file: z.string().min(1), fromS: z.number().min(0).optional(), toS: z.number().positive().optional(), cropTop: Crop, cropBottom: Crop })
  .refine((s) => s.toS === undefined || s.toS > (s.fromS ?? 0), "toS must be after fromS");
/** A log written while filming (film.mjs), beside the footage: replaces watching that file. */
const Sidecar = z.object({ events: z.array(z.object({
  atS: z.number(), kind: z.enum(["action", "big_effect", "number_jump", "fail", "rarity_popup"] as const satisfies readonly MomentSignal[]), strength: z.number().min(0).max(1), text: z.string(),
})) });
const WeekSchema = z.object({
  batch: NAME, game: GameProfileSchema, footageDir: z.string().min(1),
  videos: z.array(z.object({
    id: NAME, music: z.string().refine((m) => tracks.some((t) => t.trackId === m), "not a track in assets/music/manifest.json"), sources: z.array(Source).min(1),
    brief: z.string().min(1).max(500).optional(),
  })).min(1).max(7).refine((v) => new Set(v.map((x) => x.id)).size === v.length, "two videos have the same id"),
});
export type Week = z.infer<typeof WeekSchema>;
type WeekVideo = Week["videos"][number];

export function parseWeek(json: string): Week {
  let data: unknown;
  try { data = JSON.parse(json.replace(/^\uFEFF/, "")); } catch (e) { throw new Error(`The week file is not valid JSON: ${(e as Error).message}`); }
  const r = WeekSchema.safeParse(data);
  if (!r.success) throw new Error(`The week file is wrong: ${r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ")}`);
  return r.data;
}

type LogEvent = Omit<WatchedEvent, "kind"> & { kind: z.infer<typeof Sidecar>["events"][number]["kind"] };
type Problem = { atS: number; what: string; fix: string; blocking: boolean };
type VideoState = {
  status?: "done" | "failed"; file?: string; premise?: string; lines?: Recipe["lines"]; captions?: CaptionSet; lengthS?: number;
  /** Events per source, kept so a rerun does not pay for watching again. */
  watched?: { key: string; clips: LogEvent[][] };
  recipe?: Recipe; problems?: Problem[]; attempts?: number; tookS?: number; usd: number; error?: string;
};
type State = { videos: Record<string, VideoState> };

const defaultOut = () => join(homedir(), process.platform === "darwin" ? "Movies" : "Videos", "BloxReel");

function loadState(dir: string): State {
  const file = join(dir, "batch.json");
  // A damaged state file throws: starting empty would make and pay for every video again.
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as State) : { videos: {} };
}

const ffmpeg = (args: string[]) => promisify(execFile)("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], { maxBuffer: 16 * 1024 * 1024, windowsHide: true });

/** Stills of a video, one every `step` seconds from 0. */
async function stills(input: string[], dir: string, step: number, width: number): Promise<{ atS: number; jpeg: string }[]> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await ffmpeg([...input, "-vf", `fps=1/${step}:round=up,scale=${width}:-2`, "-frames:v", "60", "-q:v", "6", "-start_number", "0", join(dir, "%03d.jpg")]);
  return readdirSync(dir).sort().map((f, i) => ({ atS: i * step, jpeg: readFileSync(join(dir, f)).toString("base64") }));
}

function captionText(c: CaptionSet): string {
  return `YouTube title: ${c.youtube.title}\nYouTube description: ${c.youtube.description}\n\nTikTok: ${c.tiktok.caption}\n\nInstagram: ${c.instagram.caption}\n\nHashtags: ${c.hashtags.map((h) => `#${h}`).join(" ")}\n`;
}

/** The closing part: status per video, the cost ledger, Claude's own total and a forecast. */
function report(week: Week, state: State, root: string, log: (m: string) => void) {
  log(`\n${week.batch}`);
  for (const v of week.videos) {
    const s = state.videos[v.id];
    log(`  ${v.id}: ${s?.status ?? "not made yet"}${s?.status === "done" ? `, ${s.file}` : s?.error ? `, ${s.error}` : ""}`);
  }
  try { log(execFileSync(process.execPath, [join(root, "scripts", "video-cost.mjs"), "report", week.batch], { encoding: "utf8" }).trimEnd()); }
  catch (e) { log(`COST REPORT FAILED: ${(e as Error).message}`); }
  const all = Object.values(state.videos), total = all.reduce((n, s) => n + s.usd, 0), done = all.filter((s) => s.status === "done").length;
  log(`Claude's own total: $${total.toFixed(4)}`);
  if (done) log(`Forecast (not a measurement): $${(total / done).toFixed(4)} per finished video, $${((total / done) * 7).toFixed(2)} a week (x7), $${((total / done) * 30).toFixed(2)} a month (x30).`);
}

export async function runWeek(o: { week: Week; root: string; outDir?: string; count?: number; redo?: string; note?: string; client?: BrainClient; log?: (m: string) => void }) {
  const { week, root } = o;
  const log = o.log ?? ((m: string) => console.log(m));
  const outDir = o.outDir ?? defaultOut(), dir = join(outDir, week.batch);
  if (o.redo && !week.videos.some((v) => v.id === o.redo)) throw new Error(`There is no video "${o.redo}" in this week file.`);
  mkdirSync(dir, { recursive: true });
  const state = loadState(dir);
  const save = () => {
    writeFileSync(join(dir, "batch.json.tmp"), JSON.stringify(state, null, 2));
    renameSync(join(dir, "batch.json.tmp"), join(dir, "batch.json"));
  };
  const seenFile = join(outDir, ".used-stories.json");
  const premises: string[] = (() => { try { const j: unknown = JSON.parse(readFileSync(seenFile, "utf8")); return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : []; } catch { return []; } })();

  let current = "";
  const client = o.client ?? cliClient({
    onRun: ({ session, usd }) => {
      try { execFileSync(process.execPath, [join(root, "scripts", "video-cost.mjs"), "log", week.batch, current, session], { stdio: "pipe" }); }
      catch (e) { log(`COST NOT LOGGED for ${current}, session ${session}: ${(e as Error).message}`); }
      state.videos[current]!.usd += usd ?? 0;
      save();
    },
  });
  const cfg = { client, model: WRITER_MODEL, log };

  async function make(video: WeekVideo, s: VideoState) {
    const work = join(dir, "work", video.id);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    const footageDir = week.footageDir.replace(/^~(?=$|[\\/])/, homedir());

    // a. The sources, cut and cropped.
    const clips: (ClipInfo & { id: string; input: string[]; log?: LogEvent[] })[] = [];
    let sidecars = "";
    for (const [n, src] of video.sources.entries()) {
      const file = resolve(footageDir, src.file);
      if (!existsSync(file)) throw new Error(`Footage not found: ${file}`);
      const from = src.fromS ?? 0, full = (await probe(file)).durationS, len = Math.min(src.toS ?? full, full) - from;
      if (len < 2) throw new Error(`${src.file}: less than 2 seconds of footage from ${from} s`);
      const side = `${file.replace(/\.[^.\\/]*$/, "")}.events.json`;
      let events: LogEvent[] | undefined;
      if (existsSync(side)) {
        const text = readFileSync(side, "utf8");
        try { events = Sidecar.parse(JSON.parse(text.replace(/^\uFEFF/, ""))).events; }
        catch (e) { throw new Error(`Broken event log ${side}: ${(e as Error).message}`); }
        sidecars += text;
        events = events.filter((e) => e.atS >= from && e.atS <= from + len)
          .map((e) => ({ ...e, atS: e.atS - from, text: e.text.replace(/;/g, ",").slice(0, 70).trim() })).filter((e) => e.text);
      }
      const input = ["-ss", String(from), "-t", String(len), "-i", file], out = join(work, `clip-${n + 1}.mp4`);
      const top = src.cropTop ?? 0, keep = 1 - top - (src.cropBottom ?? 0);
      await ffmpeg([...input, "-vf", `crop=iw:2*floor(ih*${keep.toFixed(4)}/2):0:2*floor(ih*${top.toFixed(4)}/2),scale=-2:'min(1080,ih)',fps=30`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out]);
      const p = await probe(out);
      clips.push({ id: randomUUID(), input, path: out, durationS: p.durationS, width: p.width, height: p.height, fps: p.fps, hasAudio: p.acodec !== "", log: events });
    }

    // b. What happens, read from the uncropped picture: the game's own on-screen text is the evidence.
    const key = JSON.stringify(video.sources) + sidecars;
    if (s.watched?.key !== key) {
      const watched: LogEvent[][] = [];
      for (const c of clips) {
        if (c.log) { watched.push(c.log); continue; }
        const frames = await stills(c.input, join(work, "watch"), Math.max(0.5, c.durationS / 60), 640);
        watched.push(await watchFootage(cfg, { game: week.game, durationS: c.durationS, frames }));
      }
      s.watched = { key, clips: watched };
      save();
    }

    // c. Moments, on one clock with a gap between the clips.
    let total = 0;
    const timed = clips.map((c, k) => ({ id: c.id, durS: c.durationS, startT: clips.slice(0, k).reduce((n, x) => n + x.durationS + 5, 0) }));
    const events = s.watched.clips.flatMap((list, k) => list.map((e) => ({ t: timed[k]!.startT + e.atS, kind: e.kind, strength: e.strength, detail: e.text })));
    for (const c of clips) total += c.durationS;
    const moments: MomentCandidate[] = buildMoments(events, timed, { max: 12, min: 8 })
      .map((m) => ({ id: randomUUID(), clipId: m.clipId, startS: m.startS, endS: m.endS, signals: m.signals as MomentSignal[], score: m.score, note: m.note }));
    const frames: { momentId: string; jpegs: string[] }[] = [];
    for (const m of moments) {
      const c = clips.find((x) => x.id === m.clipId)!, jpegs: string[] = [];
      for (const at of [0.15, 0.5, 0.85]) {
        const jpg = join(work, "still.jpg");
        rmSync(jpg, { force: true });
        await ffmpeg(["-ss", String(Math.max(0, Math.min(m.startS + (m.endS - m.startS) * at, c.durationS - 0.2))), "-i", c.path, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", jpg]);
        jpegs.push(readFileSync(jpg).toString("base64"));
      }
      frames.push({ momentId: m.id, jpegs });
    }

    const lesson = (text: string): Lesson => ({ text, evidence: "review of the last version", weight: 1 });
    const noted = [...(video.brief ? [{ ...lesson(video.brief), evidence: "the plan for this video" }] : []), ...(o.note ? [lesson(o.note)] : [])];
    let lessons = noted;
    const rendered = join(work, "render.mp4");
    for (let attempt = 1; attempt <= 2; attempt++) {
      s.attempts = attempt;
      // d. The story.
      const brain = createBrain(cfg);
      const recipe = await brain.planStory({
        game: week.game, lessons, recentPremises: premises.slice(-20), plan: "cheap", videoType: "gameplay_highlight",
        moments, facts: { stats: [], seconds: total }, frames,
      });
      if (!recipe) { s.error = "no story"; save(); continue; }
      // e. The edit.
      recipe.music.trackId = video.music;
      const assets = join(root, "assets");
      const plan = planEdit(recipe, Object.fromEntries(clips.map((c) => [c.id, c])), { fontPath: join(assets, "fonts", "font.ttf"), musicPath: join(assets, "music", `${video.music}.mp3`), sfxDir: join(assets, "sfx") });
      await render(plan, rendered, "master");
      const valid = await validateOutput(rendered);
      if (!valid.ok) throw new Error(`The rendered video is not valid: ${valid.problems.join(", ")}`);
      // f. Post text, then the check of the finished video.
      const captions = await brain.writeCaptions({ game: week.game, recipe });
      const verdict = await judgeVideo(cfg, {
        game: week.game, premise: recipe.hookText, lines: recipe.lines, captions: captionText(captions),
        // Half a second in: the hook pops in word by word, so the very first frame looks like it has no text.
          frames: (await stills(["-ss", "0.5", "-i", rendered], join(work, "judge"), 1, 360)).map((f) => ({ ...f, atS: f.atS + 0.5 })),
      });
      Object.assign(s, { premise: recipe.hookText, lines: recipe.lines, captions, lengthS: recipe.lengthS, recipe, problems: verdict.problems });
      if (verdict.pass) {
        const base = `${String(week.videos.indexOf(video) + 1).padStart(2, "0")}-${video.id}`;
        s.file = join(dir, `${base}.mp4`);
        renameSync(rendered, s.file);
        writeFileSync(join(dir, `${base}.txt`), captionText(captions));
        s.status = "done";
        delete s.error;
        premises.push(recipe.hookText);
        try { writeFileSync(seenFile, JSON.stringify(premises.slice(-50))); } catch { /* only a memory aid */ }
        return;
      }
      s.error = `did not pass the check: ${verdict.problems.filter((p) => p.blocking).map((p) => p.what).join(", ")}`;
      lessons = [...noted, ...verdict.problems.map((p) => lesson(`${p.what} -> ${p.fix}`))];
      save();
    }
    s.status = "failed";
  }

  const todo = o.redo ? week.videos.filter((v) => v.id === o.redo) : week.videos.filter((v) => state.videos[v.id]?.status !== "done").slice(0, o.count);
  const failed: string[] = [];
  let stop = "";
  for (const video of todo) {
    current = video.id;
    const s = (state.videos[video.id] ??= { usd: 0 });
    const t0 = Date.now();
    log(`Making ${video.id}...`);
    try {
      await make(video, s);
      if (s.status === "done") rmSync(join(dir, "work", video.id), { recursive: true, force: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof BrainError && (isLoginError(msg) || isLimitError(msg))) {
        stop = isLoginError(msg) ? "Claude Code is not logged in. Open Terminal, type claude, log in, then run this again." : "Your Claude plan reached its limit for now. Run this again later; finished videos are kept.";
      } else {
        s.status = "failed";
        s.error = msg;
      }
    }
    s.tookS = Math.round((Date.now() - t0) / 1000);
    const rendered = join(dir, "work", video.id, "render.mp4");
    if (s.status === "failed" && existsSync(rendered)) renameSync(rendered, join(dir, "work", video.id, "rejected.mp4"));
    save();
    if (stop) break;
    if (s.status === "failed") failed.push(video.id);
    log(`${video.id}: ${s.status} (${s.tookS} s)${s.status === "failed" ? `: ${s.error}` : ""}`);
  }
  report(week, state, root, log);
  if (stop) throw new Error(stop);
  return { failed };
}

export async function main(argv: string[], root: string): Promise<number> {
  try {
    let file = "", count: number | undefined, redo: string | undefined, note: string | undefined, only = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!;
      const value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value.`); return v; };
      if (a === "--count") {
        count = Number(value());
        if (!Number.isInteger(count) || count < 1) throw new Error("--count needs a whole number of 1 or more.");
      } else if (a === "--redo") redo = value();
      else if (a === "--note") note = value();
      else if (a === "--report") only = true;
      else if (a.startsWith("--") || file) throw new Error(`Unknown option: ${a}`);
      else file = a;
    }
    if (!file) throw new Error("Usage: npm run weekly -- <week.json> [--count N] [--redo id] [--note \"text\"] [--report]");
    // npm run starts in the repo root: a relative path means relative to where the user typed the command.
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
    if (!existsSync(path)) throw new Error(`Week file not found: ${path}`);
    const week = parseWeek(readFileSync(path, "utf8"));
    if (only) {
      report(week, loadState(join(defaultOut(), week.batch)), root, (m) => console.log(m));
      return 0;
    }
    return (await runWeek({ week, root, count, redo, note })).failed.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
