import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { probe } from "@bloxreel/editor";
import { makeMedia } from "../src/deps.real";
import { createHiggsfield } from "../src/higgsfield";
import { INTRO_QUOTAS, INTRO_S, TITLE_S, beginIntro, bestShot, introPrompt, makeIntro, type IntroDeps, type IntroPayload } from "../src/logic/intro";
import { timeline } from "../src/logic/learn";
import { validateVideo } from "../src/logic/validate";
import { grabFrame, joinIntro, makeTitle, titleLines } from "../src/stitch";
import { T0, makeDeps, video } from "./fakes";

const ASSETS = join(import.meta.dirname, "../../../assets");
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...a]);
const shot = (clipId: string, startS: number, o = {}) => ({ clipId, startS, endS: startS + 6, speed: 1, frame: "fill", ...o });
const recipe = {
  version: 2, format: "progression", hookText: "Cash: 10 to 900", hookEvidence: [], videoType: "progression",
  story: { goal: 'Buy the "Roblox" tower for 900 cash!', obstacle: "", result: "" },
  shots: [shot("c1", 0), shot("c2", 1, { focus: { x: 0.9, y: 0.5, zoom: 1 } })], lines: [{ text: "First", atS: 2, durS: 1.5, role: "goal", evidence: [] }], sfx: [],
  music: { trackId: "hype-1", energy: "mid" }, ending: { nameTag: "T" }, lengthS: 12, experimental: false, language: "en",
};

let dir: string;
let server: Server;
let base: string;
/** Answers of the fake Higgsfield, changed per test. */
let hf: { states: (string | number)[]; submit: number[]; cancel: number; usd: string; seen: { path: string; auth?: string; key?: string; body?: Record<string, unknown> }[] };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "intro-test-"));
  ff("-f", "lavfi", "-i", "testsrc2=s=720x1280:r=24:d=3.04", "-c:v", "libx264", "-pix_fmt", "yuv420p", join(dir, "ai.mp4")); // silent, 24 fps, like the API
  ff("-f", "lavfi", "-i", "smptebars=s=1080x1920:r=30:d=12", "-f", "lavfi", "-i", "sine=440:r=44100:d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", join(dir, "final.mp4"));
  ff("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=8", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", join(dir, "clip.mp4"));
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const path = req.url!;
      hf.seen.push({ path, auth: req.headers.authorization, key: req.headers["idempotency-key"] as string, body: raw ? JSON.parse(raw) : undefined });
      const send = (code: number, o?: object) => { res.writeHead(code, { "content-type": "application/json" }); res.end(o ? JSON.stringify(o) : ""); };
      if (path === "/ai.mp4") return void res.end(readFileSync(join(dir, "ai.mp4")));
      if (path.startsWith("/estimate/")) return send(200, { usd: hf.usd });
      if (path.endsWith("/cancel")) return send(hf.cancel);
      if (path.endsWith("/status")) {
        const s = hf.states.length > 1 ? hf.states.shift()! : hf.states[0]!;
        return typeof s === "number" ? send(s) : send(200, { status: s, request_id: "r1", ...(s === "completed" ? { video: { url: `${base}/ai.mp4` } } : {}) });
      }
      const code = hf.submit.length > 1 ? hf.submit.shift()! : hf.submit[0]!;
      return code === 200 ? send(200, { status: "queued", request_id: "r1" }) : send(code, { detail: "no" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(() => { server?.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { hf = { states: ["queued", "in_progress", "completed"], submit: [200], cancel: 202, usd: "0.2142", seen: [] }; });

/** Real client, real ffmpeg, files on disk; only the database is a fake. */
function setup() {
  let now = T0;
  const m = makeDeps({ now: () => now });
  const root = mkdtempSync(join(dir, "r2-"));
  const at = (k: string) => join(root, k.replaceAll("/", "_"));
  copyFileSync(join(dir, "final.mp4"), at("final"));
  for (const c of ["k1", "k2"]) copyFileSync(join(dir, "clip.mp4"), at(c));
  m.deps.storage = {
    ...m.deps.storage,
    download: async (k, to) => copyFileSync(at(k), to),
    upload: async (from, k) => copyFileSync(from, at(k)),
    headObject: async (k) => (existsSync(at(k)) ? { size: statSync(at(k)).size } : null),
    deleteObject: async (k) => { m.deleted.push(k); rmSync(at(k), { force: true }); },
  };
  m.deps.media = { ...m.deps.media, withTempDir: makeMedia().withTempDir, validate: makeMedia().validate };
  m.db.videos.set("v1", video({ status: "uploading", recipe, masterKey: "final", bytes: statSync(at("final")).size, durationS: null }));

  const job = { id: "", status: "none", started: false, reason: "" };
  const spend: number[] = [];
  const x: IntroDeps = {
    d: m.deps,
    hf: createHiggsfield("id", "sec", base),
    jobs: {
      claim: async () => { if (job.id) return null; job.id = "job1"; job.status = "pending"; return job.id; },
      start: async () => !job.started && (job.started = true),
      setRequest: async () => {},
      fail: async (_id, status, reason) => { if (job.status === "pending") Object.assign(job, { status, reason }); },
      finish: async (_id, r) => {
        const v = m.db.videos.get("v1")!;
        if (v.status !== "ready") { job.status = "failed"; return null; }
        m.db.videos.set("v1", { ...v, masterKey: r.masterKey, bytes: r.bytes, durationS: r.durationS, hasAi: true });
        job.status = "completed";
        return v.masterKey;
      },
      clips: async () => [{ clipId: "c1", key: "k1", score: 0.2 }, { clipId: "c2", key: "k2", score: 0.9 }],
      aiLeft: async () => 8,
      recordSpend: async (u) => { spend.push(u.costUsd); },
    },
    media: { grabFrame, joinIntro: ({ trackId, ...a }) => joinIntro({ ...a, sfxDir: join(ASSETS, "sfx"), musicPath: join(ASSETS, "music", `${trackId}.mp3`) }), makeTitle: (a) => makeTitle({ ...a, fontPath: join(ASSETS, "fonts", "font.ttf") }) },
    sleep: async (ms) => { now += ms; },
  };
  const queue: IntroPayload[] = [];
  const upload = () => validateVideo(m.deps, "v1", (id) => beginIntro(x, id, async (p) => queue.push(p)));
  const v = () => m.db.videos.get("v1")!;
  return { ...m, x, job, spend, queue, upload, v, at };
}
/** What every failure must look like: the untouched video waits for approval, nothing refunded, the intro given back. */
function expectNormalVideo(s: ReturnType<typeof setup>) {
  expect(s.v()).toMatchObject({ status: "awaiting_approval", masterKey: "final", hasAi: false });
  expect(s.db.refunds).toEqual([]);
  expect(existsSync(s.at("final"))).toBe(true);
}

describe("AI intro", () => {
  it("happy path: a 3 s clip from the best moment is joined in front, stored, charged once and labelled", async () => {
    const s = setup();
    expect(await s.upload()).toEqual({ ok: true });
    expect(s.v().status).toBe("ready"); // waits for the intro job
    expect(await makeIntro(s.x, s.queue[0]!)).toEqual({ state: "done" });

    expect(s.v()).toMatchObject({ status: "awaiting_approval", masterKey: "u/u1/v/v1/master.mp4", hasAi: true });
    const p = await probe(s.at("u/u1/v/v1/master.mp4"));
    expect(p).toMatchObject({ width: 1080, height: 1920, fps: 30, vcodec: "h264", acodec: "aac" });
    expect(p.durationS).toBeCloseTo(12 + INTRO_S, 0);
    expect(existsSync(s.at("u/u1/v/v1/intro.mp4"))).toBe(true);
    expect(s.deleted).toEqual(expect.arrayContaining(["final", "u/u1/v/v1/intro-frame.jpg"]));
    expect(s.spend).toEqual([0.2142]);
    const sub = hf.seen.find((r) => r.path === "/kling-video/v3.0/std/image-to-video")!;
    expect(sub).toMatchObject({ auth: "Key id:sec", key: "job1", body: { duration: 3, sound: "off" } });
    expect(sub.body!.image_url).toContain("u/u1/v/v1/intro-frame.jpg");
  }, 120_000);

  it("a second run of the same job does nothing", async () => {
    const s = setup();
    await s.upload();
    const [a, b] = await Promise.all([makeIntro(s.x, s.queue[0]!), makeIntro(s.x, s.queue[0]!)]);
    expect([a.state, b.state].sort()).toEqual(["done", "skipped"]);
    expect(s.spend).toHaveLength(1);
    expect(hf.seen.filter((r) => r.path.startsWith("/kling"))).toHaveLength(1);
  }, 120_000);

  it("failed and refused clips cost nothing and leave the normal video", async () => {
    for (const [state, status] of [["failed", "failed"], ["nsfw", "nsfw"]] as const) {
      hf.states = ["in_progress", state];
      const s = setup();
      await s.upload();
      expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
      expectNormalVideo(s);
      expect(s.job.status).toBe(status);
      expect(s.spend).toEqual([]);
    }
  }, 60_000);

  it("timeout: gives up in minutes; a clip that already runs counts as spent, a queued one is cancelled", async () => {
    for (const [cancel, spent] of [[202, []], [400, [0.2142]]] as const) {
      hf.states = ["in_progress"];
      hf.cancel = cancel;
      const s = setup();
      await s.upload();
      expect(await makeIntro(s.x, s.queue[0]!)).toMatchObject({ state: "failed", reason: "Higgsfield took too long" });
      expectNormalVideo(s);
      expect(s.spend).toEqual(spent);
      expect(s.deps.now() - T0).toBeLessThan(15 * 60_000);
    }
  }, 60_000);

  it("a hiccup is retried with the same key; no balance is not", async () => {
    hf.submit = [503, 200];
    hf.states = [502, "completed"];
    const s = setup();
    await s.upload();
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("done");
    expect(hf.seen.filter((r) => r.path.startsWith("/kling")).map((r) => r.key)).toEqual(["job1", "job1"]);

    hf = { ...hf, submit: [403], seen: [] };
    const t = setup();
    await t.upload();
    expect((await makeIntro(t.x, t.queue[0]!)).state).toBe("failed");
    expectNormalVideo(t);
    expect(hf.seen.filter((r) => r.path.startsWith("/kling"))).toHaveLength(1);
  }, 120_000);

  it("no keys, kill switch, no quota left or a dead queue: the normal video right away", async () => {
    const cases: ((s: ReturnType<typeof setup>) => void)[] = [
      (s) => { s.x.hf = null; },
      (s) => { s.db.kill = "batches"; },
      (s) => { s.x.jobs.claim = async () => null; },
      (s) => { s.x.jobs.claim = async () => { throw new Error("db"); }; },
      (s) => { s.queue.push = () => { throw new Error("queue down"); }; },
    ];
    for (const change of cases) {
      const s = setup();
      change(s);
      expect(await s.upload()).toEqual({ ok: true });
      expectNormalVideo(s);
      expect(s.job.status).not.toBe("pending");
      expect(hf.seen).toEqual([]);
    }
  }, 60_000);

  it("stops before paying when a budget is used up or the price jumped", async () => {
    const cases: ((s: ReturnType<typeof setup>) => void)[] = [
      (s) => { s.x.jobs.aiLeft = async () => 0.2; },
      (s) => { s.db.spend = 99.9; },
      () => { hf.usd = "5"; },
    ];
    for (const change of cases) {
      const s = setup();
      await s.upload();
      change(s);
      expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
      expectNormalVideo(s);
      expect(hf.seen.some((r) => r.path.startsWith("/kling"))).toBe(false);
    }
  }, 60_000);

  it("the video moved on meanwhile: its file stays, the joined one is deleted", async () => {
    const s = setup();
    await s.upload();
    const join = s.x.media.joinIntro;
    s.x.media.joinIntro = async (a) => { await join(a); s.db.videos.set("v1", { ...s.v(), status: "awaiting_approval" }); };
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
    expectNormalVideo(s);
    expect(existsSync(s.at("u/u1/v/v1/master.mp4"))).toBe(false);
  }, 60_000);
});

describe("intro template", () => {
  it("off by default; on: a short title with the game's name goes in front, without an AI label or cost", async () => {
    const s = setup();
    s.x.jobs.claim = async () => null;
    s.db.posting = { ...s.db.posting, gameName: "[UPDATE] Pet Hatch Simulator", introTemplate: true };
    expect(await s.upload()).toEqual({ ok: true });
    expect(s.v().status).toBe("ready");
    expect(s.queue).toEqual([{ videoId: "v1" }]);
    expect(await makeIntro(s.x, s.queue[0]!)).toEqual({ state: "done" });
    expect(s.v()).toMatchObject({ status: "awaiting_approval", masterKey: "u/u1/v/v1/master.mp4", hasAi: false, introS: TITLE_S });
    const p = await probe(s.at("u/u1/v/v1/master.mp4"));
    expect(p).toMatchObject({ width: 1080, height: 1920, fps: 30, vcodec: "h264", acodec: "aac" });
    expect(p.durationS).toBeCloseTo(12 + TITLE_S, 0);
    expect(s.deleted).toEqual(["final"]);
    expect(s.spend).toEqual([]);
    expect(hf.seen).toEqual([]);
    if (process.env.KEEP_TITLE) copyFileSync(s.at("u/u1/v/v1/master.mp4"), process.env.KEEP_TITLE);
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed"); // a second run finds the video gone on and changes nothing
    expect(s.v().masterKey).toBe("u/u1/v/v1/master.mp4");
  }, 120_000);
  it("works without Higgsfield keys, an AI intro comes first, and a failure leaves the normal video", async () => {
    const s = setup();
    s.x.hf = null;
    s.db.posting = { ...s.db.posting, introTemplate: true };
    s.x.media.makeTitle = async () => { throw new Error("ffmpeg"); };
    await s.upload();
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
    expectNormalVideo(s);
    const t = setup();
    t.db.posting = { ...t.db.posting, introTemplate: true };
    await t.upload();
    expect(t.queue).toEqual([{ jobId: "job1", videoId: "v1" }]);
  }, 60_000);
  it("title text: tags and emoji go, long names get two even lines", () => {
    expect(titleLines("[\u{1F389}UPD 4] Pet Hatch Simulator (BETA)")).toEqual(["Pet Hatch", "Simulator"]);
    expect(titleLines("Obby but You're a Banana")).toEqual(["Obby but", "You're a Banana"]);
    expect(titleLines("[HORROR]")).toEqual(["HORROR"]);
    expect(titleLines("\u{1F525}\u{1F525}")).toEqual(["My game"]);
  });
});

describe("AI intro: small parts", () => {
  it("the plans decide the quota: Starter has none", () => {
    expect(INTRO_QUOTAS).toEqual({ pro: { n: 3, every: 10 }, studio: { n: 6, every: 10 } });
  });
  it("the picture comes from the best moment of this video's own clips", () => {
    const clips = [{ clipId: "c1", key: "k1", score: 0.2 }, { clipId: "zz", key: "other", score: 1 }];
    expect(bestShot(recipe as never, clips).key).toBe("k1");
    expect(() => bestShot(recipe as never, [])).toThrow(/no clip/);
  });
  it("the prompt holds only plain words of the story", () => {
    const p = introPrompt(recipe as never);
    expect(p).toContain("What is going on: Buy the tower for cash.");
    expect(p).not.toMatch(/roblox|"|\d{2}/i);
  });
  it("never downloads from a private address", async () => {
    const c = createHiggsfield("a", "b");
    for (const u of ["http://x.com/a.mp4", "https://127.0.0.1/a.mp4", "https://localhost/a", "https://localhost./a", "https://[::1]/a", "https://db.internal/a"]) {
      await expect(c.download(u, "x")).rejects.toThrow(/unexpected clip address/);
    }
  });
  it("the learning loop knows the intro comes first", () => {
    const tl = timeline({ ...recipe, introS: INTRO_S });
    expect(tl.shots.map((x) => x.startS)).toEqual([3, 9]);
    expect(tl.lines.map((l) => [l.role, l.startS])).toEqual([["AI intro", 0], ["goal", 5]]);
  });
});
