import "server-only";
import * as Sentry from "@sentry/nextjs";
import { randomUUID } from "node:crypto";
import { sayable, type Recipe, type Spoken } from "@bloxreel/shared";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { holdBudget } from "./budget";
import { getObject, putObject } from "./r2";

// The voice of a talk video (ElevenLabs). Keys stay here; the PC only ever gets the finished sound.
// The voice is a setting and not a name in the code: ElevenLabs switches its own default voices off on 2026-12-31.
const MODEL = "eleven_multilingual_v2", USD_PER_CHAR = 0.00008; // elevenlabs.io/pricing/api, 2026-12-23
const MAX_BYTES = 3 * 1024 * 1024; // a whole answer of the website may be 4.5 MB

const cfg = () => {
  const key = process.env.ELEVENLABS_API_KEY?.trim(), voice = process.env.ELEVENLABS_VOICE_ID?.trim();
  return key && voice && /^[A-Za-z0-9]{10,40}$/.test(voice) ? { key, voice } : null;
};
export const canSpeak = () => !!cfg();
/** Every recording has its own file: two calls at once can then never mix the words of one with the sound of the other. */
export const voiceKey = (userId: string, videoId: string, voiceId: string) => `u/${userId}/v/${videoId}/voice/${voiceId}.mp3`;

type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };

/** The seconds of every line and of every word as it is written on screen ("1/10,000" is one word there and three in the voice). */
export function timeLines(lines: string[], a: Alignment): Spoken[] {
  const said = lines.map(sayable), from = a.character_start_times_seconds, to = a.character_end_times_seconds;
  if (a.characters.join("") !== said.join(" ") || from.length !== a.characters.length || to.length !== a.characters.length) throw new Error("the voice did not time the text that was sent");
  let at = 0;
  const spans = said.map((s) => { const span = [at, at + s.length - 1] as const; at += s.length + 1; return span; });
  const cuts = [0, ...spans.slice(1).map(([first], i) => (to[spans[i]![1]]! + from[first]!) / 2), to.at(-1)!];
  return lines.map((line, i) => {
    const start = cuts[i]!;
    let p = spans[i]![0];
    const words = line.split(/\s+/).filter(Boolean).flatMap((w) => {
      const n = sayable(w).length;
      if (!n) return [];
      const word = { from: Math.max(0, from[p]! - start), to: Math.max(0, to[Math.min(p + n - 1, to.length - 1)]! - start) };
      p += n + 1;
      return [word];
    });
    return { durS: Math.max(0.05, cuts[i + 1]! - start), words };
  });
}

/** Records the talk and stores it next to the video. Null = no voice this time: the video is then made with its words on screen only. */
export async function speak(recipe: Recipe, userId: string, videoId: string): Promise<{ spoken: Spoken[]; voiceId: string } | null> {
  const c = cfg(), lines = (recipe.voice ?? []).map((l) => l.text);
  if (!c || recipe.style !== "talk" || !lines.length) return null;
  const text = lines.map(sayable).join(" ");
  const db = createAdminSupabase();
  if (!db) return null;
  let hold: Awaited<ReturnType<typeof holdBudget>> = null;
  try {
    const cost = Math.max(0.0001, text.length * USD_PER_CHAR);
    hold = await holdBudget(db, "voice", userId, videoId);
    if (!hold || Number(hold.left_usd) < cost) return null; // no money left: the words are on screen only
    const signal = AbortSignal.timeout(40_000); // both tries together: the route has to answer in time
    const ask = () => fetch(`https://api.elevenlabs.io/v1/text-to-speech/${c.voice}/with-timestamps?output_format=mp3_44100_64`, {
      method: "POST", headers: { "xi-api-key": c.key, "Content-Type": "application/json" }, signal,
      // Low stability = more feeling; 1.2 is the fastest the voice goes without sounding sped up.
      body: JSON.stringify({ text, model_id: MODEL, voice_settings: { stability: 0.35, similarity_boost: 0.75, style: 0.45, use_speaker_boost: true, speed: 1.2 } }),
    });
    let r = await ask();
    if (r.status === 429 || r.status >= 500) r = await ask();
    if (!r.ok) throw new Error(`elevenlabs ${r.status}`); // never the body: it can repeat the request
    const j = (await r.json()) as { audio_base64: string; alignment: Alignment | null };
    const { error } = await db.from("ai_usage").insert({ user_id: userId, video_id: videoId, provider: "elevenlabs", model: MODEL, cost_usd: cost });
    if (error) Sentry.captureMessage(`ai_usage insert failed: ${error.message}`);
    const audio = Buffer.from(j.audio_base64, "base64");
    if (!j.alignment || !audio.length || audio.length > MAX_BYTES) throw new Error(`elevenlabs answer: ${audio.length} bytes, ${j.alignment ? "timed" : "not timed"}`);
    const spoken = timeLines(lines, j.alignment), voiceId = randomUUID();
    await putObject(voiceKey(userId, videoId, voiceId), audio, "audio/mpeg");
    return { spoken, voiceId };
  } catch (e) {
    Sentry.captureException(e);
    return null;
  } finally {
    if (hold) await db.from("ai_usage").delete().eq("id", hold.hold_id); // the real cost is in by now
  }
}

/** The recorded sound for the PC that makes this video, as base64. */
export async function voiceFor(recipe: { voiceId?: string }, userId: string, videoId: string): Promise<string | undefined> {
  return recipe.voiceId ? (await getObject(voiceKey(userId, videoId, recipe.voiceId), MAX_BYTES)).toString("base64") : undefined;
}
