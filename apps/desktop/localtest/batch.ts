// A week of videos from recordings already on this computer: npm run weekly -- week.json
// Claude runs through the Claude Code installed here; finished videos and the state land in <videos>/BloxReel/<batch>/.
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { BrainError, createBrain, GameProfileSchema, judgeVideo, watchFootage, WRITER_MODEL, type BrainClient, type CaptionSet, type Lesson, type MomentCandidate, type WatchedEvent } from "@bloxreel/brain";
import { buildMoments } from "@bloxreel/director/src/moments";
import { fitTalk, planEdit, probe, render, validateOutput, type ClipInfo } from "@bloxreel/editor";
import { LOOKS, STYLES, type MomentSignal, type Recipe, type Style } from "@bloxreel/shared";
import { canSpeak, speakAll } from "@bloxreel/voice";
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
  /** The game's own music can be heard in the recordings: their sound is left out, because our track must be the only music. <take>.sounds.wav beside a take (its effects without the music) is used instead. */
  gameMusic: z.boolean().optional(),
  /** The recordings show the game's own camera (first-person cooking): their shots are cut wide. */
  gameCamera: z.boolean().optional(),
  /** What the owner said about earlier weeks. The story writer gets every note. */
  ownerNotes: z.array(z.string().min(1).max(400)).max(8).optional(),
  videos: z.array(z.object({
    id: NAME,
    /** Only for the older silent story with big texts. Without it the video is made like a player's own post: a clip, a voice or a skit, with the game's own sound. */
    music: z.string().refine((m) => tracks.some((t) => t.trackId === m), "not a track in assets/music/manifest.json").optional(),
    /** Leave out to let the writer choose. */
    style: z.enum(STYLES).optional(),
    /** Only for style talk: how it looks. Leave out to let the writer choose. */
    look: z.enum(LOOKS).optional(), sources: z.array(Source).min(1),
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
type Problem = Awaited<ReturnType<typeof judgeVideo>>["problems"][number];
type Step = "full" | "story" | "captions";
/** Hard stop: AI money per video, over all attempts and all runs. */
const STOP_USD = 0.25;
const TYPICAL: Record<Step, number> = { full: 0.17, story: 0.07, captions: 0.015 };
const STOPPED = `the $${STOP_USD} stop for this video is reached`;
type OnRun = NonNullable<NonNullable<Parameters<typeof cliClient>[0]>["onRun"]>;
type VideoState = {
  status?: "done" | "failed" | "look"; file?: string; premise?: string; lines?: Recipe["lines"]; captions?: CaptionSet; lengthS?: number;
  /** Events per source, kept so a rerun does not pay for watching again. */
  watched?: { key: string; clips: LogEvent[][] };
  /** partial = cut short or without its story call: left out of the averages. */
  attemptCosts?: { step: Step; usd: number; partial?: boolean; owner?: boolean }[];
  /** A story that was paid for but has no finished video yet. */
  draft?: { key: string; recipe: Recipe };
  /** The recipe or post text was changed by hand and cut again: finished by a person, not passed by the judge. */
  byHand?: boolean;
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

const attemptsOf = (state: State, step: Step) => Object.values(state.videos).flatMap((v) => v.attemptCosts ?? []).filter((a) => a.step === step && !a.partial).map((a) => a.usd);
const mean = (l: number[]) => l.reduce((n, x) => n + x, 0) / l.length;

/** The closing part: status per video, the cost ledger, Claude's own total and a forecast. */
function report(week: Week, state: State, root: string, log: (m: string) => void) {
  log(`\n${week.batch}`);
  for (const v of week.videos) {
    const s = state.videos[v.id];
    const spent = (s?.attemptCosts ?? []).map((a) => `${a.step} $${a.usd.toFixed(2)}${a.owner ? " (owner redo)" : ""}`).join(", ");
    log(`  ${v.id}: ${s?.status ?? "not made yet"}${s?.status === "done" ? `${s.byHand ? " (fixed by hand)" : ""}, ${s.file}` : s?.error ? `, ${s.error}` : ""}${spent ? ` | ${spent}` : ""}`);
  }
  try { log(execFileSync(process.execPath, [join(root, "scripts", "video-cost.mjs"), "report", week.batch], { encoding: "utf8" }).trimEnd()); }
  catch (e) { log(`COST REPORT FAILED: ${(e as Error).message}`); }
  const all = Object.values(state.videos), total = all.reduce((n, s) => n + s.usd, 0), done = all.filter((s) => s.status === "done").length;
  const per = (step: Step) => { const l = attemptsOf(state, step); return `${l.length ? `$${mean(l).toFixed(4)}` : "-"} (${l.length})`; };
  log(`Claude's own total: $${total.toFixed(4)}`);
  log(`Per attempt: full ${per("full")}, story fix ${per("story")}, captions fix ${per("captions")}`);
  log(`Videos that need a look: ${all.filter((s) => s.status === "look").length}`);
  if (!done) return;
  const each = total / done;
  log(`Per finished video, failed attempts and unfinished videos included: $${each.toFixed(4)}`);
  log(`Forecast (not a measurement): $${(each * 7).toFixed(2)} a week (x7), $${(each * 30).toFixed(2)} a month (x30).`);
}

export async function runWeek(o: { week: Week; root: string; outDir?: string; count?: number; redo?: string; ownerRedo?: boolean; rerender?: string; note?: string; client?: BrainClient | ((onRun: OnRun) => BrainClient); log?: (m: string) => void }) {
  const { week, root } = o;
  const log = o.log ?? ((m: string) => console.log(m));
  const outDir = o.outDir ?? defaultOut(), dir = join(outDir, week.batch);
  if (o.redo && !week.videos.some((v) => v.id === o.redo)) throw new Error(`There is no video "${o.redo}" in this week file.`);
  if (o.rerender && !week.videos.some((v) => v.id === o.rerender)) throw new Error(`There is no video "${o.rerender}" in this week file.`);
  mkdirSync(dir, { recursive: true });
  const state = loadState(dir);
  if (o.rerender && !state.videos[o.rerender]?.recipe) throw new Error(`"${o.rerender}" has no saved recipe yet.`);
  const save = () => {
    writeFileSync(join(dir, "batch.json.tmp"), JSON.stringify(state, null, 2));
    renameSync(join(dir, "batch.json.tmp"), join(dir, "batch.json"));
  };
  const seenFile = join(outDir, ".used-stories.json");
  const premises: string[] = (() => { try { const j: unknown = JSON.parse(readFileSync(seenFile, "utf8")); return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : []; } catch { return []; } })();

  const recentLooks = week.videos.flatMap((v) => state.videos[v.id]?.recipe?.look ?? []);
  const recentShapes = week.videos.flatMap((v) => state.videos[v.id]?.recipe?.shape ?? []);
  const recentStyles: Style[] = week.videos.flatMap((v) => state.videos[v.id]?.recipe?.style ?? []);
  const typical = (step: Step) => { const l = attemptsOf(state, step); return l.length ? mean(l) : TYPICAL[step]; };
  if (o.ownerRedo && !o.redo) throw new Error("--owner-redo needs --redo <id>.");
  // A redo the owner asked for himself gets its own $0.25, for this run only; any other redo stays inside the first one.
  const before = o.ownerRedo ? state.videos[o.redo!]?.usd ?? 0 : 0;
  const spentOf = (id: string) => (state.videos[id]?.usd ?? 0) - before;
  if (o.ownerRedo) log(`OWNER REDO of ${o.redo}: a fresh $${STOP_USD} on top of the $${before.toFixed(2)} already spent. Only for a redo the owner asked for himself.`);
  if (o.redo) {
    const spent = spentOf(o.redo);
    if (spent + typical("full") > STOP_USD) throw new Error(`"${o.redo}" has already spent $${spent.toFixed(2)}; ${STOPPED}, so it cannot be redone.`);
  }

  let current = "", guess = 0;
  const onRun: OnRun = ({ session, usd }) => {
    try { execFileSync(process.execPath, [join(root, "scripts", "video-cost.mjs"), "log", week.batch, current, session], { stdio: "pipe" }); }
    catch (e) { log(`COST NOT LOGGED for ${current}, session ${session}: ${(e as Error).message}`); }
    state.videos[current]!.usd += usd ?? guess; // a killed call reports no price: count the guess, never nothing
    save();
  };
  const base = typeof o.client === "function" ? o.client(onRun) : o.client ?? cliClient({ onRun });
  const client: BrainClient = {
    messages: {
      async create(p, opts) {
        // A guess at this call's price, so the stop holds inside an attempt too.
        const est = p.model !== WRITER_MODEL ? 0.012 : p.messages.length > 1 ? 0.05 : 0.08;
        if (spentOf(current) + est > STOP_USD) throw new BrainError("budget", STOPPED);
        guess = est;
        return base.messages.create(p, opts);
      },
    },
  };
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
      const sounds = `${file.replace(/\.[^.\\/]*$/, "")}.sounds.wav`;
      const sound = !week.gameMusic ? [] : existsSync(sounds) ? ["-ss", String(from), "-t", String(len), "-i", sounds, "-map", "0:v", "-map", "1:a"] : ["-an"];
      await ffmpeg([...input, ...sound, "-vf", `crop=iw:2*floor(ih*${keep.toFixed(4)}/2):0:2*floor(ih*${top.toFixed(4)}/2),scale='if(gt(ih,iw),min(1080,iw),-2)':'if(gt(ih,iw),-2,min(1080,ih))',fps=30`,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out]);
      const p = await probe(out);
      // Stable over reruns, so a saved story still points at its clips.
      const h = createHash("sha256").update(`${video.id} ${n}`).digest("hex");
      clips.push({ id: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`, input, path: out, durationS: p.durationS, width: p.width, height: p.height, fps: p.fps, hasAudio: p.acodec !== "", log: events });
    }

    const number = `${String(week.videos.indexOf(video) + 1).padStart(2, "0")}-${video.id}`;
    if (video.style && video.style !== "clip" && !canSpeak()) throw new Error("This computer has no voice yet. Run: node packages/voice/setup.mjs");
    const lookFile = join(dir, `${number}.needs-a-look`);
    // The price is in the name, every try counted. A redo changes it: the earlier file takes the new name and is replaced.
    const put = (from: string, base: string) => {
      const old = s.file;
      s.file = `${base} $${s.usd.toFixed(2)}.mp4`;
      if (old && old !== s.file && existsSync(old)) renameSync(old, s.file);
      renameSync(from, s.file);
    };
    let heard: Recipe["voice"];
    const edit = async (story: Recipe, out: string) => {
      const assets = join(root, "assets"), sources = Object.fromEntries(clips.map((c) => [c.id, c])), voice = story.style ? await speakAll(story, join(work, "voice")) : [];
      const r = story.style === "talk" ? fitTalk(story, sources, voice) : story;
      const plan = planEdit(r, sources, {
        fontPath: join(assets, "fonts", "font.ttf"), musicPath: r.style ? undefined : join(assets, "music", `${video.music}.mp3`), sfxDir: join(assets, "sfx"),
        ...(r.style ? { captionFontPath: join(assets, "fonts", "caption.ttf"), emojiDir: join(assets, "emoji"), bubbleDir: join(assets, "bubble"), comicFontPath: join(assets, "fonts", "comic.ttf"), talkDir: join(assets, "talk"), voice } : {}),
      });
      await render(plan, out, "master");
      const valid = await validateOutput(out);
      if (!valid.ok) throw new Error(`The rendered video is not valid: ${valid.problems.join(", ")}`);
      heard = r.voice; // the real times: the checker would call the planned ones a delay
    };
    if (o.rerender) {
      const out = join(work, "render.mp4");
      await edit(s.recipe!, out);
      put(out, join(dir, number));
      writeFileSync(join(dir, `${number}.txt`), s.captions ? captionText(s.captions) : "");
      for (const ext of ["mp4", "txt"]) rmSync(`${lookFile}.${ext}`, { force: true });
      Object.assign(s, { status: "done", byHand: true, premise: s.recipe!.hookText, lines: s.recipe!.lines, lengthS: s.recipe!.lengthS });
      delete s.error;
      return;
    }

    const key = JSON.stringify(video.sources) + sidecars;
    const draftKey = JSON.stringify([key, video.brief, o.note]);
    let reuse = !o.redo && s.draft?.key === draftKey ? s.draft.recipe : undefined;
    const spentOut = () => `stopped at the $${STOP_USD} limit, spent $${spentOf(video.id).toFixed(2)}${before ? ` in this owner redo, $${s.usd.toFixed(2)} in all` : ""}`;
    if (spentOf(video.id) + typical(reuse ? "captions" : "full") > STOP_USD) {
      s.status = "failed";
      s.error = spentOut();
      return;
    }

    let pending: { step: Step; from: number; partial: boolean } | undefined = { step: "full", from: s.usd, partial: !!reuse };
    const close = (cut: boolean) => {
      if (!pending) return;
      (s.attemptCosts ??= []).push({ step: pending.step, usd: s.usd - pending.from, ...(o.ownerRedo ? { owner: true } : {}), ...(cut || pending.partial ? { partial: true } : {}) });
      pending = undefined;
      save();
    };
    /** The version to keep: the one with the fewest blocking problems, the first on a tie. */
    let best: { blocking: number; file: string; recipe: Recipe; captions?: CaptionSet; problems: Problem[] } | undefined;
    let passed = false, stopped = false, whole = false;
    try {
      // b. What happens, read from the uncropped picture: the game's own on-screen text is the evidence.
      if (video.music && s.watched?.key !== key) {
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
      const events = (s.watched?.clips ?? []).flatMap((list, k) => list.map((e) => ({ t: timed[k]!.startT + e.atS, kind: e.kind, strength: e.strength, detail: e.text })));
      for (const c of clips) total += c.durationS;
      // Marks the game's own camera, as the app does while filming: those shots stay wide.
      const shots = week.gameCamera ? timed.map((c) => ({ t: c.startT, name: "game", hud: false })) : undefined;
      // A clip lives from one long take, so the new styles get whole recordings with a still every 1.25 s; the old story gets short moments.
      const moments: MomentCandidate[] = !video.music ? clips.map((c) => ({ id: randomUUID(), clipId: c.id, startS: 0, endS: Math.floor(c.durationS * 100) / 100, signals: [], score: 1, note: c.log?.map((e) => `${e.atS.toFixed(1)}s ${e.text}`).join("; ") }))
        : buildMoments(events, timed, { max: 12, min: 8, shots }).map((m) => ({ id: randomUUID(), clipId: m.clipId, startS: m.startS, endS: m.endS, signals: m.signals as MomentSignal[], score: m.score, note: m.note }));
      const frames: { momentId: string; jpegs: string[]; atS?: number[] }[] = [];
      if (!video.music) {
        const step = Math.max(1.25, total / 80);
        for (const m of moments) {
          const list = await stills(["-i", clips.find((x) => x.id === m.clipId)!.path], join(work, "watch"), step, 270);
          frames.push({ momentId: m.id, jpegs: list.map((f) => f.jpeg), atS: list.map((f) => f.atS) });
        }
      } else for (const m of moments) {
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
      const noted = [...(video.brief ? [{ ...lesson(video.brief), evidence: "the plan for this video" }] : []), ...(week.ownerNotes ?? []).map((n) => ({ ...lesson(n), evidence: "the owner's review of an earlier week" })), ...(o.note ? [lesson(o.note)] : [])];
      const brain = createBrain(cfg);
      let step: Step = "full", problems: Problem[] = [];
      let thread: NonNullable<Parameters<typeof brain.planStory>[1]>["thread"] = [];
      let recipe: Recipe | undefined, captions: CaptionSet | undefined, rendered = "";
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) {
          close(false);
          if (spentOf(video.id) + typical(step) > STOP_USD) { stopped = true; break; }
          pending = { step, from: s.usd, partial: false };
        }
        s.attempts = attempt;
        const fix = problems.map((p) => `${p.what} -> ${p.fix}`);
        if (step === "captions") {
          captions = await brain.writeCaptions({ game: week.game, recipe: recipe!, fix: problems.filter((p) => p.step === "captions").map((p) => `${p.what} -> ${p.fix}`) });
        } else {
          // d. The story: the saved one, a revision of the last draft, or a new one.
          const reused = reuse;
          reuse = undefined;
          const revise = step === "story";
          // Somebody telling about the game is what the client asked for (2026-12-23); the other styles are made when the week file names them.
          const talk = !video.music && (video.style === "talk" || (!video.style && canSpeak()));
          const story = reused ?? await (video.music ? brain.planStory : talk ? brain.planTalk : brain.planShort)({
            game: week.game, lessons: revise ? noted : [...noted, ...fix.map(lesson)], recentPremises: premises.slice(-20), plan: "cheap", videoType: "gameplay_highlight",
            moments, facts: { stats: [], seconds: total }, frames, recentStyles, styles: video.style ? [video.style] : ["clip"], looks: video.look ? [video.look] : undefined, recentLooks, recentShapes,
          }, {
            thread,
            problems: revise ? { final: JSON.stringify({ premise: recipe!.hookText, lines: (recipe!.voice ?? recipe!.lines).map(({ text, atS }) => ({ text, atS })) }), list: fix } : undefined,
            // The brief is a lesson: never "experiment" against the plan.
            rand: () => 1,
          });
          if (!story) { s.error = "no story"; step = "full"; thread = []; continue; }
          recipe = story;
          if (video.music) recipe.music.trackId = video.music;
          s.draft = { key: draftKey, recipe };
          save();
          // e. The edit.
          rendered = join(work, `render-${attempt}.mp4`);
          try {
            await edit(recipe, rendered);
          } catch (e) {
            if (reused) delete s.draft; // or every rerun would fail on the same saved story
            throw e;
          }
          best ??= { blocking: Infinity, file: rendered, recipe, problems: [] };
          // f. Post text.
          captions = await brain.writeCaptions({ game: week.game, recipe });
        }
        // The check of the finished video.
        const verdict = await judgeVideo(cfg, {
          game: week.game, style: recipe!.style, premise: recipe!.hookText, lines: heard ?? recipe!.lines, captions: captionText(captions),
          // Only what the filming log measured: never the story, the brief or what Haiku guessed from pictures.
          facts: [...new Set(clips.flatMap((c) => c.log?.map((e) => e.text) ?? []))],
          // Half a second in: the hook pops in word by word, so the very first frame looks like it has no text.
          frames: (await stills(["-ss", "0.5", "-i", rendered], join(work, "judge"), 1, 360)).map((f) => ({ ...f, atS: f.atS + 0.5 })),
        });
        const blocking = verdict.problems.filter((p) => p.blocking);
        if (verdict.pass || blocking.length < best!.blocking) best = { blocking: blocking.length, file: rendered, recipe: recipe!, captions, problems: verdict.problems };
        if ((passed = verdict.pass)) break;
        if (blocking.some((p) => p.step === "footage")) break;
        problems = verdict.problems;
        // Without the writer's conversation (a saved story) a new story is a full attempt.
        step = blocking.every((p) => p.step === "captions") ? "captions" : thread!.length ? "story" : "full";
      }
      whole = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof BrainError && e.kind === "budget") stopped = true;
      else if (!best || best.blocking === Infinity || (e instanceof BrainError && (isLoginError(msg) || isLimitError(msg)))) throw e;
      else log(`${video.id}: the retry failed: ${msg}`);
    } finally {
      close(!whole);
    }

    if (!best) {
      s.status = "failed";
      if (stopped) s.error = spentOut();
      return;
    }
    delete s.byHand;
    Object.assign(s, { premise: best.recipe.hookText, lines: best.recipe.lines, captions: best.captions, lengthS: best.recipe.lengthS, recipe: best.recipe, problems: best.problems });
    const out = passed ? join(dir, number) : lookFile;
    put(best.file, out);
    writeFileSync(`${out}.txt`, best.captions ? captionText(best.captions) : "");
    delete s.draft;
    if (passed) {
      s.status = "done";
      delete s.error;
      for (const ext of ["mp4", "txt"]) rmSync(`${lookFile}.${ext}`, { force: true });
      premises.push(best.recipe.hookText);
      if (best.recipe.style) recentStyles.push(best.recipe.style);
      if (best.recipe.look) recentLooks.push(best.recipe.look);
      if (best.recipe.shape) recentShapes.push(best.recipe.shape);
      try { writeFileSync(seenFile, JSON.stringify(premises.slice(-50))); } catch { /* only a memory aid */ }
    } else {
      s.status = "look";
      const why = best.blocking === Infinity ? "not checked" : best.problems.filter((p) => p.blocking).map((p) => p.what).join(", ");
      s.error = `needs a look: ${why}${stopped ? ` (${spentOut()})` : ""}`;
    }
  }

  const one = o.redo ?? o.rerender;
  const todo = one ? week.videos.filter((v) => v.id === one) : week.videos.filter((v) => !["done", "look"].includes(state.videos[v.id]?.status ?? "")).slice(0, o.count);
  const failed: string[] = [], look: string[] = [];
  let stop = "";
  for (const video of todo) {
    current = video.id;
    const s = (state.videos[video.id] ??= { usd: 0 });
    const t0 = Date.now();
    log(`Making ${video.id}...`);
    try {
      await make(video, s);
      if (s.status === "done" || s.status === "look") rmSync(join(dir, "work", video.id), { recursive: true, force: true });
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
    const rendered = join(dir, "work", video.id, "render-1.mp4");
    if (s.status === "failed" && existsSync(rendered)) renameSync(rendered, join(dir, "work", video.id, "rejected.mp4"));
    save();
    if (stop) break;
    if (s.status === "failed") failed.push(video.id);
    if (s.status === "look") look.push(video.id);
    log(`${video.id}: ${s.status} (${s.tookS} s)${s.status === "done" ? "" : `: ${s.error}`}`);
  }
  report(week, state, root, log);
  if (stop) throw new Error(stop);
  return { failed, look };
}

export async function main(argv: string[], root: string): Promise<number> {
  try {
    let file = "", count: number | undefined, redo: string | undefined, note: string | undefined, rerender: string | undefined, only = false, ownerRedo = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!;
      const value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value.`); return v; };
      if (a === "--count") {
        count = Number(value());
        if (!Number.isInteger(count) || count < 1) throw new Error("--count needs a whole number of 1 or more.");
      } else if (a === "--redo") redo = value();
      else if (a === "--rerender") rerender = value(); // no AI: cuts again from the recipe and post text in batch.json
      else if (a === "--owner-redo") ownerRedo = true;
      else if (a === "--note") note = value();
      else if (a === "--report") only = true;
      else if (a.startsWith("--") || file) throw new Error(`Unknown option: ${a}`);
      else file = a;
    }
    if (!file) throw new Error("Usage: npm run weekly -- <week.json> [--count N] [--redo id [--owner-redo]] [--rerender id] [--note \"text\"] [--report]");
    // npm run starts in the repo root: a relative path means relative to where the user typed the command.
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
    if (!existsSync(path)) throw new Error(`Week file not found: ${path}`);
    const week = parseWeek(readFileSync(path, "utf8"));
    if (only) {
      report(week, loadState(join(defaultOut(), week.batch)), root, (m) => console.log(m));
      return 0;
    }
    return (await runWeek({ week, root, count, redo, ownerRedo, rerender, note })).failed.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
