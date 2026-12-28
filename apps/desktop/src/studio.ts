// Pure logic (no Tauri imports) so vitest can run it.
import type { FilmedPlan } from "@bloxreel/shared";

/** studioId: the exact open Studio to film (test mode). */
export type GameRef = { id: string; name: string; placeId: number | null; universeId: number; studioId?: string };
export type StudioInfo = { id: string; name?: string; mode?: string; placeId?: number | null; universeId?: number | null; file?: string };

/** Wrong game open in Studio. canForce: exactly one Studio is open, so "Film it anyway" can take it. */
export class WrongPlaceError extends Error {
  constructor(message: string, public canForce: boolean) {
    super(message);
    this.name = "WrongPlaceError";
  }
}

/** Studio runs but lists nothing: we cannot tell "no place open" from "MCP switched off", so both are said. */
export const NO_STUDIO = "Studio shows no open game. Open your game in Studio. If it is already open, turn on Studio MCP: Assistant, the ... menu, Manage MCP Servers.";
/** How media.rs starts its sentence for a blocked ffmpeg or ffprobe; it goes to the screen whole. */
export const BLOCKED = "Your antivirus or Windows blocked ";
export const isBlocked = (s: string) => s.startsWith(BLOCKED) || s.startsWith("Your Mac blocked ");
export const STUDIO_GONE = "The Studio window you were filming is closed. Open your game again, then press the button once more.";
export const BLIND = "Studio's window is minimized, so Roblox draws nothing. Open the window and leave it open. No video was used up.";
export const PLAY_MODE = "Stop the play test in Studio first, then try again.";
export const DISK_FULL = "Your disk is almost full. Free up at least 5 GB and try again.";
export const NO_CHARACTER = "Your character never spawned. Make sure pressing Play in Studio drops you into the game, then try again.";

/** list_roblox_studios text -> the Studio to film. Throws a sentence the UI can show as-is. */
export function pickStudio(text: string, game: { name: string; placeId: number | null; universeId: number; studioId?: string }, force = false): StudioInfo {
  let studios: StudioInfo[] = [];
  try { studios = (JSON.parse(text) as { studios?: StudioInfo[] }).studios ?? []; } catch { /* not JSON: treated as none */ }
  studios = studios.filter((s) => s && typeof s.id === "string");
  if (!studios.length) throw new Error(NO_STUDIO);
  // The chosen one was closed: never film another one in its place.
  if (game.studioId && !studios.some((s) => s.id === game.studioId)) throw new Error(STUDIO_GONE);
  const hit = (game.studioId ? studios.find((s) => s.id === game.studioId) : undefined)
    ?? (game.universeId ? studios.find((s) => s.universeId === game.universeId) : undefined)
    ?? (game.placeId ? studios.find((s) => s.placeId === game.placeId) : undefined)
    ?? (studios.length === 1 && (force || !studios[0]!.placeId) ? studios[0] : undefined); // no placeId = a local file
  if (!hit) {
    const names = studios.map((s) => s.name ?? s.file ?? "Untitled").join('", "');
    throw new WrongPlaceError(`Studio has "${names}" open, but you picked "${game.name}". Open ${game.name} in Studio, or film what is open.`, studios.length === 1);
  }
  if (typeof hit.mode === "string" && hit.mode.toLowerCase() !== "edit") throw new Error(PLAY_MODE);
  return hit;
}

// ---- Director console lines ----
const PREFIX = "[BLOXREEL]";
export type Poi = { id: number; kind: string; dist: number; name: string };
export type DirState = {
  t: number; ready: boolean; busy: boolean; pos: [number, number, number]; poi: Poi[];
  btn: { i: number; text: string }[]; actions: string[]; stats: { n: string; v: unknown }[];
};
export type DirEvent = { t: number; kind: string; strength: number; detail: string };
export type ShotMark = { t: number; name: string; hud: boolean };
export type Press = { id: number; x: number; y: number; text: string };

export function createReader(run: number) {
  const seen = new Set<string>();
  const events: DirEvent[] = [];
  const shots: ShotMark[] = [];
  const first = new Map<string, unknown>(), last = new Map<string, unknown>();
  let state: DirState | undefined, done: string | undefined;
  return {
    /** Feed the whole console text; only lines of this run count. Returns what is new plus the latest state. */
    feed(text: string) {
      const presses: Press[] = [];
      for (const line of text.split("\n")) {
        const i = line.indexOf(PREFIX);
        if (i < 0) continue;
        const raw = line.slice(i).trim();
        let j: Record<string, unknown>;
        try { j = JSON.parse(raw.slice(PREFIX.length)) as Record<string, unknown>; } catch { continue; }
        if (j.run !== run) continue;
        if (j.type === "state") {
          const s = j as unknown as DirState;
          if (!state || s.t >= state.t) {
            state = { ...s, poi: s.poi ?? [], btn: s.btn ?? [], actions: s.actions ?? [], stats: s.stats ?? [] };
            for (const { n, v } of state.stats) { if (!first.has(n)) first.set(n, v); last.set(n, v); }
          }
        } else if (j.type === "done") {
          done = String(j.reason ?? "done");
        } else if (!seen.has(raw)) {
          seen.add(raw);
          if (j.type === "event") events.push({ t: Number(j.t), kind: String(j.kind), strength: Number(j.strength), detail: String(j.detail ?? "") });
          else if (j.type === "shot") shots.push({ t: Number(j.t), name: String(j.name), hud: j.hud === true });
          else if (j.type === "press") presses.push({ id: Number(j.id), x: Number(j.x), y: Number(j.y), text: String(j.text ?? "") });
        }
      }
      return { state, events, shots, presses, done };
    },
    /** One entry per stat name, the ones that changed first. */
    facts: () => [...first.keys()].map((name) => ({ name, from: first.get(name), to: last.get(name) }))
      .sort((a, b) => Number(b.from !== b.to) - Number(a.from !== a.to)),
  };
}

// ---- request limits: one value over them is a 400 for the whole call ----
export type Fact = { name: string; from: unknown; to: unknown };
const value = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : String(v).slice(0, 40));

/** Limits of DirectorState in apps/web/src/app/api/agent/step/route.ts. */
export function stepState(s: DirState, facts: Fact[], moments: number) {
  const shown = new Set(s.stats.map((x) => x.n));
  return {
    position: s.pos,
    nearby: s.poi.slice(0, 40).map((p) => ({ name: p.name.slice(0, 80), kind: p.kind.slice(0, 80), distance: p.dist })),
    buttons: s.btn.slice(0, 8).map((b) => b.text.slice(0, 60)),
    stats: facts.filter((f) => shown.has(f.name)).slice(0, 12).map((f) => ({ n: f.name.slice(0, 40), v: value(f.to) })),
    lastActions: s.actions.slice(-10).map((a) => a.slice(0, 80)),
    moments: Math.min(1000, moments),
    elapsedS: s.t,
  };
}

/** Limits of `facts` in apps/web/src/app/api/videos/recipe/route.ts. */
export const recipeFacts = (facts: Fact[], seconds: number) => ({
  stats: facts.slice(0, 40).map((f) => ({ name: f.name.slice(0, 40), from: value(f.from), to: value(f.to) })),
  seconds: Math.min(3600, Math.round(seconds)),
});

// ---- recipe body size ----
export type Frame = { momentId: string; jpegs: string[]; score: number };
/** Body under maxBytes: first drop every third jpeg, then whole frames of the lowest-score moments. */
export function fitRecipeBody(videoId: string, frames: Frame[], facts: unknown, maxBytes = 3_000_000, plan?: FilmedPlan | null) {
  const body = (fs: Frame[]) => ({ videoId, frames: fs.map(({ momentId, jpegs }) => ({ momentId, jpegs })), facts, ...(plan ? { plan } : {}) });
  const size = (fs: Frame[]) => JSON.stringify(body(fs)).length;
  // The server refuses more than 12 frame sets: the best ones stay, in their order.
  const best = new Set([...frames].sort((a, b) => b.score - a.score).slice(0, 12));
  let fs = frames.filter((f) => best.has(f));
  if (size(fs) > maxBytes) fs = fs.map((f) => ({ ...f, jpegs: f.jpegs.slice(0, 2) }));
  while (size(fs) > maxBytes && fs.length > 1) {
    const low = fs.reduce((a, b) => (b.score < a.score ? b : a));
    fs = fs.filter((f) => f !== low);
  }
  return body(fs);
}

// ---- plain-language errors ----
const raw = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "");
export const rawError = raw;
const sentence = (s: string) => s.length < 220 && /^[A-Z][^{}]*[a-z][^{}]*[.!?]$/.test(s.trim());

/** A free account has its one filmed video: the next versions are asked for on the website. */
export const REVISE_FIRST = "Your free video is ready. Tell us on the website what to change and we make the next version.";
export const reviseFirst = (e: unknown) => raw(e).includes("revise_first");

/** The server has no video left to give: a normal end of a batch, not a failure. */
export const outOfVideos = (e: unknown) => raw(e).includes("no_videos_left") || reviseFirst(e);

export function friendlyError(e: unknown): string {
  if ((e as { name?: unknown } | null)?.name === "AbortError") return "Cancelled."; // signal.throwIfAborted()
  const r = raw(e);
  if (isBlocked(r)) return r;
  if (/os error 112\b|No space left/i.test(r)) return DISK_FULL;
  if (r === "signed_out") return "You were signed out. Link this PC again.";
  if (r.startsWith("network")) return "No internet connection. Check it and try again.";
  const m = /^http (\d+): ?([\s\S]*)$/.exec(r);
  if (m) {
    const status = Number(m[1]);
    let code = "";
    try { code = String((JSON.parse(m[2]!) as { error?: unknown }).error ?? ""); } catch { /* not JSON */ }
    if (code === "revise_first") return REVISE_FIRST;
    if (code === "no_videos_left") return "You have no videos left. Get more on the website.";
    if (code === "blocked") return "This account is blocked. Contact support.";
    if (code === "no_game") return "That game was not found. Pick it again on the website.";
    if (status === 429) return "Slow down a little, then try again.";
    if (status === 503) return "BloxReel is paused for a moment. Try again soon.";
    return sentence(code) ? code : "Something went wrong.";
  }
  return sentence(r) ? r : "Something went wrong.";
}

/** Waits for Approve on the website. A dropped connection is ignored until the code runs out. */
export async function pollLink(poll: () => Promise<string>, waitMs: number, expiresMs: number, stopped: () => boolean, sleep = (ms: number) => new Promise<unknown>((r) => setTimeout(r, ms))) {
  const end = Date.now() + expiresMs;
  while (!stopped()) {
    await sleep(waitMs);
    if (stopped()) break;
    let s = "pending";
    try { s = await poll(); } catch (e) { if (!raw(e).startsWith("network")) throw e; }
    if (s === "approved" || s === "denied" || s === "expired") return s;
    if (s === "slow_down") waitMs += 5000;
    if (Date.now() >= end) return "expired";
  }
  return "stopped";
}
