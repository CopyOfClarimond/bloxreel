// Test kit only: the desktop API (docs/desktop-api.md) on this computer. No account, no database, no website.
// The story is written by our real code; finished videos land in the user's own video folder.
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { anthropicClient, createBrain, findHighlights, findStories, pickScripts, repairHighlight, seeShot, type BrainClient } from "@bloxreel/brain";
import { canSpeak, speakAll, type Spoken } from "@bloxreel/voice";
import { FilmedPlanSchema, HighlightSchema, LIMITS, SCAN_MAX_BYTES, ScanBodySchema, type MomentSignal, type Recipe, type Style } from "@bloxreel/shared";
import { fallbackRecipe, pickTrack } from "../../web/src/lib/server/recipe";
import { claudeState, cliClient, isLimitError, isLoginError, type ClaudeState } from "./claude-cli";

export const PORT = 3199; // the app turns test mode on for exactly this address (src-tauri/src/api.rs)
const PART = 64 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const win = process.platform === "win32";

export type Ai = { mode: "claude" | "api" | "none"; note?: string };
const CHECK = "Until then your videos get a simpler edit.";
const NOTES: Record<Exclude<ClaudeState, "ok"> | "limit", string> = {
  missing: `Claude Code was not found on this computer. Install it from claude.com/claude-code and log in. ${CHECK}`,
  login: `Claude Code is not logged in. Open Terminal, type claude, press Enter and log in. ${CHECK}`,
  limit: `Your Claude plan reached its limit for now. ${CHECK}`,
};

type Clip = { id: string; startS: number; endS: number; signals?: string[]; score?: number; note?: string };
type Video = { id: string; game: string; status: "reserved" | "uploading" | "ready" | "refunded"; clips: Clip[]; recipe?: Promise<Recipe>; voice?: Spoken[]; simple?: boolean; file?: string };
type Upload = { id: string; key: string; video: Video; kind: "clip" | "final"; bytes: number; etags: Map<number, string> };

class Fail extends Error { constructor(public status: number, message: string) { super(message); } }

const Id = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const Value = z.union([z.string().max(40), z.number().finite()]).transform(String);
const Short = z.string().max(80);
// Same limits as the real routes in apps/web/src/app/api, so a body they refuse fails here too.
const BODY = {
  start: z.object({ videoId: Id, kind: z.enum(["clip", "final"]), bytes: z.number().int().positive().max(MAX_FILE) }),
  complete: z.object({
    key: z.string().max(200), uploadId: Id, parts: z.array(z.object({ partNumber: z.number().int(), etag: z.string() })).min(1).max(100), bytes: z.number().optional(),
    clip: z.object({
      id: Id, startS: z.number().min(0), endS: z.number(), signals: z.array(z.string().max(40)).max(8).optional(),
      score: z.number().min(0).max(1).optional(), note: z.string().max(300).optional(),
    }).refine((c) => c.endS > c.startS).optional(),
  }),
  recipe: z.object({
    videoId: Id,
    frames: z.array(z.object({ momentId: Id, jpegs: z.array(z.string().max(200 * 1024).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/)).min(1).max(3) })).max(12).default([]),
    facts: z.object({ stats: z.array(z.object({ name: z.string().max(40), from: Value, to: Value })).max(40), seconds: z.number().min(0).max(3600) }).optional(),
    plan: FilmedPlanSchema.optional(),
  }),
  step: z.object({
    videoId: Id, plan: z.string().max(300).optional(),
    state: z.object({
      position: z.unknown(), nearby: z.array(z.object({ name: Short, kind: Short, distance: z.number() })).max(40), buttons: z.array(z.string().max(60)).max(8).default([]),
      stats: z.array(z.object({ n: z.string().max(40), v: z.union([z.string().max(40), z.number(), z.boolean()]).transform(String) })).max(12).default([]),
      lastActions: z.array(Short).max(10), moments: z.number().int().min(0).max(1000), elapsedS: z.number().min(0).max(3600),
    }),
  }),
};

/** "2026-12-16 14.05 Wins 0 to 5.mp4": valid on Mac and Windows, never overwrites. */
export function videoName(dir: string, premise: string, now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const title = premise.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "") || "Video";
  const base = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())} ${title}`;
  for (let i = 1; ; i++) {
    const p = join(dir, `${base}${i > 1 ? ` (${i})` : ""}.mp4`);
    if (!existsSync(p)) return p;
  }
}

/** The app's own log file, so "Copy problem report" holds our lines too. The app strips private parts. */
const appLog = join(win ? process.env.APPDATA ?? homedir() : join(homedir(), "Library/Application Support"), "app.bloxreel.desktop/work/bloxreel.log");
function writeLog(msg: string) {
  console.log(`  ${msg}`);
  try { mkdirSync(dirname(appLog), { recursive: true }); appendFileSync(appLog, `${new Date().toISOString().slice(11, 19)}Z [helper] ${msg}\n`); } catch { /* the terminal has it */ }
}

function showInFolder(file: string) {
  const p = win ? spawn("explorer.exe", [`/select,"${file}"`], { windowsVerbatimArguments: true }) : spawn("open", ["-R", file]);
  p.on("error", () => {});
}

const LINKED = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>BloxReel</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#fafafa;font:16px/1.5 system-ui,sans-serif;text-align:center}
main{animation:i .18s cubic-bezier(.2,.8,.2,1)}@keyframes i{from{opacity:0;transform:scale(.97)}}@media(prefers-reduced-motion:reduce){main{animation:none}}
i{display:grid;place-items:center;width:64px;height:64px;margin:0 auto 20px;border-radius:50%;background:#b6ff2e;color:#09090b;font:800 30px/1 system-ui}h1{font-size:28px;margin:0 0 6px}p{margin:0;color:#a1a1aa}</style>
<main><i aria-hidden="true">&#10003;</i><h1>Linked</h1><p>Go back to the BloxReel app.</p></main></html>`;

export type Options = { port?: number; outDir?: string; open?: boolean; ai?: Ai["mode"]; client?: BrainClient; log?: (m: string) => void };

export async function startServer(o: Options = {}) {
  const log = o.log ?? writeLog;
  const outDir = o.outDir ?? join(homedir(), win ? "Videos" : "Movies", "BloxReel");
  const tmp = mkdtempSync(join(tmpdir(), "bloxreel-test-"));
  const tokens = new Set<string>(), codes = new Set<string>();
  const videos = new Map<string, Video>(), uploads = new Map<string, Upload>();
  // Kept on disk, so a restart does not bring back a joke that was already used.
  const seenFile = join(outDir, ".used-stories.json");
  const premises: string[] = (() => { try { const j: unknown = JSON.parse(readFileSync(seenFile, "utf8")); return Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : []; } catch { return []; } })();
  let opened = false, port = 0;
  const recentStyles: Style[] = [];

  const key = process.env.ANTHROPIC_API_KEY;
  let ai: Ai = { mode: "none" }, checked = 0;
  const checkAi = async () => {
    if (o.ai) return void (ai = { mode: o.ai });
    if (key) return void (ai = { mode: "api" });
    if (Date.now() - checked < 5000 || (ai.mode === "claude" && checked)) return;
    const s = await claudeState();
    checked = Date.now();
    const next: Ai = s === "ok" ? { mode: "claude" } : { mode: "none", note: NOTES[s] };
    if (next.mode !== ai.mode || next.note !== ai.note) log(next.note ?? "Claude Code found: it will write the stories.");
    ai = next;
  };
  const client = () => o.client ?? (ai.mode === "api" ? anthropicClient(key!) : cliClient());
  const brain = () => createBrain({ client: client(), log: (m) => log(`story: ${m}`) });

  const video = (id: string) => { const v = videos.get(id); if (!v) throw new Fail(404, "Video not found"); return v; };
  const clean = (u: Upload) => { uploads.delete(u.id); rmSync(join(tmp, u.id), { recursive: true, force: true }); };

  async function writeRecipe(v: Video, b: z.infer<typeof BODY.recipe>): Promise<Recipe> {
    const order = new Map(b.frames.map((f, i) => [f.momentId, i]));
    if (v.clips.every((c) => order.has(c.id))) v.clips.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
    const stats = (b.facts?.stats ?? []).slice(0, 20);
    await checkAi();
    let recipe: Recipe | null = null;
    if (ai.mode !== "none") {
      const t0 = Date.now();
      log("Writing the story with Claude. This takes one to four minutes.");
      const input = {
        game: { name: v.game, genre: "", description: "", mechanics: [], currencies: [], rarityWords: [] },
        lessons: [], recentPremises: premises.slice(-20), plan: "cheap" as const, videoType: "gameplay_highlight" as const,
        moments: v.clips.map((c) => ({ id: c.id, clipId: c.id, startS: c.startS, endS: c.endS, signals: (c.signals ?? []) as MomentSignal[], score: c.score, note: c.note })),
        facts: b.facts && { stats, seconds: b.facts.seconds }, frames: b.frames,
        storyPlan: b.plan,
      };
      // Like a player's own post first; the older silent story when this recording carries no such idea.
      recipe = await brain().planShort({ ...input, recentStyles, styles: canSpeak() ? undefined : ["clip"] }).then(async (r) => {
        if (r?.voice?.length) { log("Recording the voice. This takes one to four minutes."); v.voice = await speakAll(r, join(tmp, `voice-${v.id}`)); }
        if (r?.style) recentStyles.push(r.style);
        return r;
      }).catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        if (isLoginError(msg) || isLimitError(msg)) throw e;
        log(`The new style did not work out: ${msg.slice(0, 300)}`);
        return null;
      }).then((r) => r ?? brain().planStory(input)).catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        log(`Claude could not write the story: ${msg}`);
        if (ai.mode === "claude" && (isLoginError(msg) || isLimitError(msg))) { ai = { mode: "none", note: NOTES[isLoginError(msg) ? "login" : "limit"] }; checked = Date.now(); }
        return null;
      });
      log(`${recipe ? "Story ready" : "No story this time, making the simple edit"} (${Math.round((Date.now() - t0) / 1000)} s).`);
    }
    if (!recipe && b.plan) throw new Fail(422, "We could not make a good story from this recording. Your video credit is back, so please try again.");
    v.simple = !recipe;
    recipe ??= fallbackRecipe(v.clips.map((c) => ({ id: c.id, start_s: c.startS, end_s: c.endS, heuristic_score: c.score ?? null, note: c.note })), v.game, "gameplay_highlight", stats, premises.slice(-20));
    if (!recipe.style) recipe.music.trackId = pickTrack("hype");
    premises.push(recipe.hookText);
    try { mkdirSync(outDir, { recursive: true }); writeFileSync(seenFile, JSON.stringify(premises.slice(-50))); } catch { /* only a memory aid */ }
    return recipe;
  }

  async function finish(u: Upload, parts: { partNumber: number; etag: string }[], clip?: Clip) {
    if (parts.length !== u.etags.size || parts.some((p) => u.etags.get(p.partNumber) !== p.etag)) throw new Fail(400, "Upload parts do not match");
    const file = join(tmp, u.id, "all"), v = u.video;
    writeFileSync(file, "");
    for (let n = 1; n <= u.etags.size; n++) appendFileSync(file, readFileSync(join(tmp, u.id, String(n))));
    if (statSync(file).size !== u.bytes) { clean(u); throw new Fail(422, "The upload is incomplete. Try again."); }
    const head = Buffer.alloc(8), fd = openSync(file, "r");
    readSync(fd, head); closeSync(fd);
    if (head.toString("latin1", 4) !== "ftyp") { clean(u); throw new Fail(422, "This file is not a video."); }
    if (u.kind === "clip") {
      if (!clip) throw new Fail(400, "Clip details are missing");
      if (!v.clips.some((c) => c.id === clip.id)) v.clips.push(clip);
    } else {
      mkdirSync(outDir, { recursive: true });
      v.file = videoName(outDir, (await v.recipe)?.hookText ?? v.game);
      copyFileSync(file, v.file);
      v.status = "ready";
      log(`Your video is ready: ${v.file}`);
      if (o.open !== false && !opened) { opened = true; showInFolder(v.file); } // once: later videos land in the folder that is already open
    }
    clean(u);
  }

  type Handler = (b: unknown) => unknown;
  const open: Record<string, Handler> = {
    "/api/device/start": () => {
      const deviceCode = randomUUID();
      codes.add(deviceCode);
      return { deviceCode, userCode: "TEST-MODE", verificationUrl: `http://127.0.0.1:${port}/linked`, intervalS: 1, expiresIn: 600 };
    },
    "/api/device/poll": (b) => {
      const { deviceCode } = z.object({ deviceCode: z.string() }).parse(b);
      if (!codes.delete(deviceCode)) return { status: "expired" };
      const deviceToken = randomUUID();
      tokens.add(deviceToken);
      return { status: "approved", deviceToken, userEmail: "test@localhost" };
    },
  };
  const authed: Record<string, Handler> = {
    "/api/me": async () => {
      await checkAi();
      return { email: "test@localhost", plan: "cheap", credits: 99, testMode: true, ai, games: [{ id: "My game in Studio", name: "My game in Studio", placeId: null, universeId: 0, perDay: 1, times: ["18:00"] }] };
    },
    // The app sends the name of the place that is open in Studio as the game id: there is no game list to look it up in.
    "/api/videos/reserve": (b) => {
      const { gameId } = z.object({ gameId: z.string().trim().min(1).max(100) }).parse(b);
      const v: Video = { id: randomUUID(), game: gameId, status: "reserved", clips: [] };
      videos.set(v.id, v);
      log(`Making a video of "${gameId}".`);
      return { videoId: v.id, isTrial: false };
    },
    "/api/videos/refund": (b) => {
      const v = video(z.object({ videoId: Id }).parse(b).videoId);
      if (v.status === "ready" || v.status === "refunded") throw new Fail(409, "Not refundable");
      v.status = "refunded";
      for (const u of uploads.values()) if (u.video === v) clean(u);
      return { ok: true };
    },
    "/api/videos/status": (b) => {
      const v = video(z.object({ videoId: Id }).parse(b).videoId);
      return { status: v.status, error: null, isTrial: false, previewUrl: null, file: v.file ?? null, note: v.simple ? ai.note ?? "This one is a simple edit: Claude found no story in this recording." : null };
    },
    "/api/videos/recipe": async (b) => {
      const body = BODY.recipe.parse(b), v = video(body.videoId);
      if (v.recipe) return { recipe: await v.recipe, isTrial: false, voice: v.voice };
      if (v.status === "ready" || v.status === "refunded") throw new Fail(409, "Video is not recording");
      if (!v.clips.length) throw new Fail(409, "Upload the clips first");
      if (body.frames.some((f) => !v.clips.some((c) => c.id === f.momentId))) throw new Fail(400, "Invalid request");
      v.recipe = writeRecipe(v, body);
      v.recipe.catch(() => { v.recipe = undefined; });
      return { recipe: await v.recipe, isTrial: false, voice: v.voice };
    },
    // Steering through the Claude Code program takes many seconds per step, too slow to be useful: the Director plays by itself.
    "/api/agent/step": async (b) => {
      const body = BODY.step.parse(b), v = video(body.videoId);
      if (v.status !== "reserved") throw new Fail(409, "Video is not recording");
      if (ai.mode !== "api") return { result: null };
      const s = await brain().nextDirectorAction({ plan: body.plan, state: body.state }).catch((e: unknown) => (log(`steering: ${e}`), null));
      return s ? { result: s.action, plan: s.plan } : { result: null };
    },
    // Claude reads the game's scripts and finds its rarest moments. The code goes to Claude only; the log says what was found, never the code.
    "/api/games/scan": async (b) => {
      const body = ScanBodySchema.parse(b);
      await checkAi();
      if (ai.mode === "none") return {};
      const t0 = Date.now(), cfg = { client: client(), log };
      const took = () => `(${Math.round((Date.now() - t0) / 1000)} s)`;
      try {
        if (body.step === "pick") {
          log(`Claude is reading your game: ${body.index.scripts.length} scripts. This happens once per game and can take a few minutes.`);
          const r = await pickScripts(cfg, body.index);
          log(`Claude chose ${r.scripts.length} scripts to read ${took()}.`);
          return r;
        }
        if (body.step === "see") {
          const r = await seeShot(cfg, body);
          log(r.shown ? `the ending is visible ${took()}` : `the ending is not visible: ${r.why} ${took()}`);
          return r;
        }
        if (body.step === "repair") {
          const r = await repairHighlight(cfg, { ...body, highlight: HighlightSchema.parse(body.highlight) });
          log(`"${body.highlight.title}" did not play: ${r.reason} Trying once more ${took()}.`);
          return r;
        }
        if (body.step === "plan") {
          const plans = await findStories(cfg, { index: body.index, sources: body.sources, highlights: body.highlights.map((h) => HighlightSchema.parse(h)), count: body.count, avoid: [...body.avoid, ...premises.slice(-20)] });
          log(`Claude planned ${plans.length} stories ${took()}.`);
          return { plans };
        }
        const highlights = await findHighlights(cfg, body.index, body.sources);
        log(highlights.length ? `Claude found ${highlights.length} moments ${took()}:` : `Claude found no rare moments in this game ${took()}.`);
        for (const h of highlights) log(`  ${h.oneIn ? `1 in ${h.oneIn.toLocaleString("en-US")}: ` : ""}${h.gameName || h.title}`);
        return { highlights };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log(`Claude could not read the game: ${msg.slice(0, 200)}`);
        return {};
      }
    },
    "/api/uploads/start": (b) => {
      const { videoId, kind, bytes } = BODY.start.parse(b), v = video(videoId);
      if (v.status === "ready" || v.status === "refunded") throw new Fail(409, "Video not uploadable");
      v.status = "uploading";
      const id = randomUUID(), u: Upload = { id, key: `test/${videoId}/${kind}-${id}.mp4`, video: v, kind, bytes, etags: new Map() };
      mkdirSync(join(tmp, id));
      uploads.set(id, u);
      const urls = Array.from({ length: Math.ceil(bytes / PART) }, (_, i) => ({ partNumber: i + 1, url: `http://127.0.0.1:${port}/part/${id}/${i + 1}` }));
      return { key: u.key, partSize: PART, uploadId: id, urls };
    },
    "/api/uploads/complete": async (b) => {
      const body = BODY.complete.parse(b), u = uploads.get(body.uploadId);
      if (!u || u.key !== body.key) throw new Fail(404, "Upload not found");
      await finish(u, body.parts, body.clip);
      return { ok: true };
    },
    "/api/uploads/abort": (b) => {
      const u = uploads.get(z.object({ key: z.string(), uploadId: z.string() }).parse(b).uploadId);
      if (u) clean(u);
      return { ok: true };
    },
  };

  async function read(req: IncomingMessage, max: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const c of req as AsyncIterable<Buffer>) {
      if ((n += c.length) > max) throw new Fail(413, "Too large");
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const json = (status: number, body: unknown, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }).end(JSON.stringify(body)); };
    const path = (req.url ?? "/").split("?")[0]!;
    try {
      // Only the app on this computer: a web page always sends Origin with a POST or PUT, and a rebound domain sends its own Host.
      if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== undefined) throw new Fail(403, "Forbidden");
      if (req.method === "GET" && path === "/health") return json(200, { app: "bloxreel-test" });
      if (req.method === "GET" && path === "/linked") return void res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(LINKED);
      const part = /^\/part\/([0-9a-f-]{36})\/(\d{1,3})$/.exec(path);
      if (req.method === "PUT" && part) {
        const u = uploads.get(part[1]!), n = Number(part[2]);
        const size = u ? Math.min(PART, u.bytes - (n - 1) * PART) : 0;
        if (!u || n < 1 || size <= 0) throw new Fail(404, "Upload not found");
        const data = await read(req, size);
        if (data.length !== size) throw new Fail(400, "Wrong part size");
        writeFileSync(join(tmp, u.id, String(n)), data);
        const etag = `"${createHash("md5").update(data).digest("hex")}"`;
        u.etags.set(n, etag);
        return json(200, {}, { ETag: etag });
      }
      const handler = open[path] ?? authed[path];
      if (req.method !== "POST" || !handler) throw new Fail(404, "Not found");
      if (!open[path] && !tokens.has((req.headers.authorization ?? "").replace(/^Bearer /, ""))) throw new Fail(401, "Link again");
      const raw = await read(req, path === "/api/games/scan" ? SCAN_MAX_BYTES : path === "/api/videos/recipe" ? 3.5 * 1024 * 1024 : path === "/api/agent/step" ? LIMITS.toolResultMaxBytes : 64 * 1024);
      json(200, await handler(JSON.parse(raw.toString("utf8") || "{}")));
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof Fail) return json(e.status, { error: e.message });
      if (e instanceof z.ZodError || e instanceof SyntaxError) { log(`${path}: bad request: ${e.message.slice(0, 500)}`); return json(400, { error: "Invalid request" }); }
      log(`${path}: ${e instanceof Error ? e.stack ?? e.message : e}`);
      json(500, { error: "Something went wrong." });
    }
  }

  const server = createServer((req, res) => void handle(req, res));
  server.requestTimeout = 0;
  await new Promise<void>((ok, no) => server.once("error", no).listen(o.port ?? PORT, "127.0.0.1", ok));
  port = (server.address() as { port: number }).port;
  void checkAi();
  const close = () => { server.close(); server.closeAllConnections(); rmSync(tmp, { recursive: true, force: true }); };
  return { port, outDir, close };
}
