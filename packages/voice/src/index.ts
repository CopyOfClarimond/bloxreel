import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { sayable } from "@bloxreel/shared";

// The whole script is spoken as one take, so it sounds like one person in one moment, and is then cut into its lines.
// It needs an NVIDIA card and packages/voice/setup.mjs. Without them a video is made without talking: a bad voice is
// worse than none (berko, 2026-12-23).

type Look = "punch" | "reveal" | "comic";
/** Who talks, described the way the model takes it. The seed is the take that was picked for this description. */
const VOICES = {
  narrator: { seed: 10, instruct: "Man in his mid twenties, dry deadpan storyteller on TikTok, low energy, conversational, sounds tired and slightly amused, natural breaths and pauses. Not an announcer." },
  kid: { seed: 10, instruct: "Teenage male, 16, dry deadpan whisper into a cheap microphone, resigned to his fate, natural conversational rhythm with hesitation." },
  adult: { seed: 11, instruct: "American dad in his late forties, slightly raspy warm low voice, overconfident and smug, casual conversational delivery at a family barbecue, natural." },
} as const;
/** Who tells about the game in a talk video, and how fast. wpm was measured on the videos each look is taken from. */
const TALKERS: Record<Look, { seed: number; instruct: string; wpm: number }> = {
  punch: { seed: 10, wpm: 215, instruct: "Young American man, 21, a game developer talking straight to his phone camera on TikTok. Fast, warm, confident and excited, like telling a friend a secret. Natural human rhythm, clear emphasis on key words. Not an announcer." },
  reveal: { seed: 10, wpm: 225, instruct: "Young man, 20, TikTok game recommender, smooth energetic voice, fast steady pace, genuinely amazed, smiling while he talks, pitch rises on surprising words." },
  comic: { seed: 10, wpm: 265, instruct: "Extremely excited young male gaming YouTuber, very fast, shouting with joy, big pitch swings, every sentence is an exclamation, playful and dramatic." },
};
export type Spoken = { path: string; durS: number; words?: { from: number; to: number }[] };
type Job = { lines: string[]; instruct: string; seed: number; out: string; tight?: boolean };
/** Speaks the lines into job.out and says where each one is, in seconds. */
export type Engine = (job: Job) => Promise<{ from: number; to: number; words?: [number, number][] }[]>;

/** More than this is heard as sped up. */
const MAX_TEMPO = 1.15;
const HOME = join(homedir(), ".bloxreel", "voice");
const PYTHON = join(HOME, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const ffmpeg = (args: string[]) => promisify(execFile)(process.env.BLOXREEL_FFMPEG ?? "ffmpeg", args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });

/** Can this computer record a voice? */
export const canSpeak = () => [PYTHON, join(HOME, "qwen.py"), join(HOME, "model", "model.safetensors.index.json")].every((f) => existsSync(f));

const qwen: Engine = (job) => new Promise((done, fail) => {
  const p = spawn(PYTHON, [join(HOME, "qwen.py")], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf8" } });
  let out = "", err = "";
  p.stdout.on("data", (d: Buffer) => { out += d; });
  p.stderr.on("data", (d: Buffer) => { err = (err + d).slice(-2000); });
  p.on("error", fail);
  p.on("close", (code) => {
    if (code) return fail(new Error(`The voice could not be recorded: ${err.trim().split("\n").at(-1)}`));
    try { done((JSON.parse(out.trim().split("\n").at(-1)!) as { lines: Awaited<ReturnType<Engine>> }).lines); } catch (e) { fail(e as Error); }
  });
  p.stdin.end(JSON.stringify(job));
});

export { sayable };

async function gainOf(take: string): Promise<number> {
  const { stderr } = await ffmpeg(["-hide_banner", "-nostats", "-i", take, "-af", "ebur128", "-f", "null", "-"]);
  const loud = Number([...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
  return Number.isFinite(loud) && loud > -60 ? -17 - loud : 0;
}

/** A talk video keeps its take whole: the picture is cut on the voice, not the voice on the picture. */
async function speakTalk(lines: string[], look: Look, dir: string, engine: Engine): Promise<Spoken[]> {
  const take = join(dir, "take.wav"), path = join(dir, "talk.wav"), { wpm, ...voice } = TALKERS[look], said = lines.map(sayable);
  const parts = await engine({ ...voice, lines: said, out: take, tight: true });
  const total = parts.at(-1)!.to, tempo = Math.min(look === "comic" ? 1.35 : MAX_TEMPO, Math.max(1, wpm / ((said.join(" ").split(" ").length / total) * 60)));
  await ffmpeg(["-y", "-v", "error", "-i", take, "-af", `volume=${(await gainOf(take)).toFixed(1)}dB,atempo=${tempo.toFixed(3)},alimiter=limit=0.8:level=false,aresample=44100`, "-ac", "1", "-c:a", "pcm_s16le", path]);
  return parts.map((p, i) => {
    // "1/10,000" is one word on screen and three in the voice.
    let k = 0;
    const words = lines[i]!.split(/\s+/).filter(Boolean).flatMap((w) => {
      const count = sayable(w).split(" ").filter(Boolean).length, heard = p.words?.slice(k, k + count) ?? [];
      k += count;
      return count ? [{ from: heard[0]?.[0] ?? NaN, to: heard.at(-1)?.[1] ?? NaN }] : [];
    });
    const ok = words.length > 0 && words.every((w) => Number.isFinite(w.from) && Number.isFinite(w.to));
    return { path, durS: (p.to - p.from) / tempo, ...(ok ? { words: words.map((w) => ({ from: Math.max(0, w.from - p.from) / tempo, to: Math.max(0, w.to - p.from) / tempo })) } : {}) };
  });
}

/** Every line of a recipe as its own wav, in order. The same order goes into the editor's assets.voice. */
export async function speakAll(recipe: { style?: string; look?: Look; speaker?: "kid" | "adult"; voice?: { text: string; durS: number }[] }, dir: string, engine: Engine = qwen): Promise<Spoken[]> {
  const lines = recipe.voice ?? [];
  if (!lines.length) return [];
  mkdirSync(dir, { recursive: true });
  if (recipe.style === "talk") return speakTalk(lines.map((l) => l.text), recipe.look ?? "punch", dir, engine);
  const take = join(dir, "take.wav"), parts = await engine({ ...VOICES[recipe.style === "skit" ? recipe.speaker ?? "kid" : "narrator"], lines: lines.map((l) => sayable(l.text)), out: take });
  // One gain for the whole take: a whispered line stays quieter than a shout.
  const gain = await gainOf(take);
  const out: Spoken[] = [];
  for (const [i, l] of lines.entries()) {
    const { from, to } = parts[i]!, path = join(dir, `line-${i}.wav`);
    const say = async (tempo: number): Promise<Spoken> => {
      const trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,areverse";
      await ffmpeg(["-y", "-v", "error", "-i", take, "-af", `atrim=${from.toFixed(3)}:${to.toFixed(3)},asetpts=PTS-STARTPTS,volume=${gain.toFixed(1)}dB,${trim},afade=t=in:d=0.02,${trim},afade=t=in:d=0.02,atempo=${tempo.toFixed(3)},alimiter=limit=0.8:level=false,aresample=44100`, "-ac", "1", "-c:a", "pcm_s16le", path]);
      return { path, durS: (statSync(path).size - 78) / (44100 * 2) }; // 16-bit mono after a 78-byte header
    };
    const first = await say(1), tempo = (first.durS / l.durS) * 1.01;
    if (first.durS > l.durS && tempo > MAX_TEMPO) throw new Error(`"${l.text}" takes ${first.durS.toFixed(1)} s to say but has only ${l.durS.toFixed(1)} s`);
    out.push(first.durS > l.durS ? await say(tempo) : first);
  }
  return out;
}
