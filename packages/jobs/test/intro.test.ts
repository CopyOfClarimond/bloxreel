import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probe } from "@bloxreel/editor";
import { makeDb, makeMedia } from "../src/deps.real";
import { TITLE_S, beginIntro, makeIntro, type IntroDeps, type IntroPayload } from "../src/logic/intro";
import { timeline } from "../src/logic/learn";
import { validateVideo } from "../src/logic/validate";
import { joinIntro, makeTitle, titleLines } from "../src/stitch";
import { makeDeps, video } from "./fakes";

const ASSETS = join(import.meta.dirname, "../../../assets");
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...a]);
const shot = (clipId: string, startS: number) => ({ clipId, startS, endS: startS + 6, speed: 1, frame: "fill" });
const recipe = {
  version: 2, format: "progression", hookText: "Cash: 10 to 900", hookEvidence: [], videoType: "progression",
  story: { goal: 'Buy the "Roblox" tower for 900 cash!', obstacle: "", result: "" },
  shots: [shot("c1", 0), shot("c2", 1)], lines: [{ text: "First", atS: 2, durS: 1.5, role: "goal", evidence: [] }], sfx: [],
  music: { trackId: "hype-1", energy: "mid" }, ending: { nameTag: "T" }, lengthS: 12, experimental: false, language: "en",
};

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "intro-test-"));
  ff("-f", "lavfi", "-i", "smptebars=s=1080x1920:r=30:d=12", "-f", "lavfi", "-i", "sine=440:r=44100:d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", join(dir, "final.mp4"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Real ffmpeg, files on disk; only the database is a fake. */
function setup() {
  const m = makeDeps();
  const root = mkdtempSync(join(dir, "r2-"));
  const at = (k: string) => join(root, k.replaceAll("/", "_"));
  copyFileSync(join(dir, "final.mp4"), at("final"));
  m.deps.storage = {
    ...m.deps.storage,
    download: async (k, to) => copyFileSync(at(k), to),
    upload: async (from, k) => copyFileSync(from, at(k)),
    headObject: async (k) => (existsSync(at(k)) ? { size: statSync(at(k)).size } : null),
    deleteObject: async (k) => { m.deleted.push(k); rmSync(at(k), { force: true }); },
  };
  m.deps.media = { ...m.deps.media, withTempDir: makeMedia().withTempDir, validate: makeMedia().validate };
  m.db.videos.set("v1", video({ status: "uploading", recipe, masterKey: "final", bytes: statSync(at("final")).size, durationS: null }));

  const x: IntroDeps = {
    d: m.deps,
    media: { joinIntro: ({ trackId, ...a }) => joinIntro({ ...a, sfxDir: join(ASSETS, "sfx"), musicPath: join(ASSETS, "music", `${trackId}.mp3`) }), makeTitle: (a) => makeTitle({ ...a, fontPath: join(ASSETS, "fonts", "font.ttf") }) },
  };
  const queue: IntroPayload[] = [];
  const upload = () => validateVideo(m.deps, "v1", (id) => beginIntro(x, id, async (p) => queue.push(p)));
  const v = () => m.db.videos.get("v1")!;
  return { ...m, x, queue, upload, v, at };
}
/** What every failure must look like: the untouched video waits for approval, nothing refunded. */
function expectNormalVideo(s: ReturnType<typeof setup>) {
  expect(s.v()).toMatchObject({ status: "awaiting_approval", masterKey: "final" });
  expect(s.db.refunds).toEqual([]);
  expect(existsSync(s.at("final"))).toBe(true);
}
const on = (s: ReturnType<typeof setup>, o = {}) => (s.db.posting = { ...s.db.posting, introTemplate: true, ...o });

describe("intro template", () => {
  it("off by default: the video goes straight on", async () => {
    const s = setup();
    expect(await s.upload()).toEqual({ ok: true });
    expectNormalVideo(s);
    expect(s.queue).toEqual([]);
  }, 60_000);

  it("on: a short title with the game's name goes in front", async () => {
    const s = setup();
    on(s, { gameName: "[UPDATE] Pet Hatch Simulator" });
    expect(await s.upload()).toEqual({ ok: true });
    expect(s.v().status).toBe("ready");
    expect(s.queue).toEqual([{ videoId: "v1" }]);
    expect(await makeIntro(s.x, s.queue[0]!)).toEqual({ state: "done" });
    expect(s.v()).toMatchObject({ status: "awaiting_approval", masterKey: "u/u1/v/v1/master-intro.mp4", introS: TITLE_S });
    const p = await probe(s.at("u/u1/v/v1/master-intro.mp4"));
    expect(p).toMatchObject({ width: 1080, height: 1920, fps: 30, vcodec: "h264", acodec: "aac" });
    expect(p.durationS).toBeCloseTo(12 + TITLE_S, 0);
    expect(s.deleted).toEqual(["final"]);
    if (process.env.KEEP_TITLE) copyFileSync(s.at("u/u1/v/v1/master-intro.mp4"), process.env.KEEP_TITLE);
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed"); // a second run finds the video gone on and changes nothing
    expect(s.v().masterKey).toBe("u/u1/v/v1/master-intro.mp4");
  }, 120_000);

  it("a failure or a dead queue leaves the normal video", async () => {
    const s = setup();
    on(s);
    s.x.media.makeTitle = async () => { throw new Error("ffmpeg"); };
    await s.upload();
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
    expectNormalVideo(s);
    const t = setup();
    on(t);
    t.queue.push = () => { throw new Error("queue down"); };
    expect(await t.upload()).toEqual({ ok: true });
    expectNormalVideo(t);
  }, 60_000);

  it("the video moved on meanwhile: its file stays, the joined one is deleted", async () => {
    const s = setup();
    on(s);
    await s.upload();
    const join = s.x.media.joinIntro;
    s.x.media.joinIntro = async (a) => { await join(a); s.db.videos.set("v1", { ...s.v(), status: "awaiting_approval" }); };
    expect((await makeIntro(s.x, s.queue[0]!)).state).toBe("failed");
    expectNormalVideo(s);
    expect(existsSync(s.at("u/u1/v/v1/master-intro.mp4"))).toBe(false);
  }, 60_000);

  it("a server-made video keeps its live file when the intro comes too late", async () => {
    const s = setup();
    on(s);
    const live = "u/u1/v/v1/master.mp4";
    copyFileSync(s.at("final"), s.at(live));
    s.db.videos.set("v1", video({ status: "ready", recipe, masterKey: live, parentId: "v0" }));
    const join = s.x.media.joinIntro;
    s.x.media.joinIntro = async (a) => { await join(a); s.db.videos.set("v1", { ...s.v(), status: "awaiting_approval" }); };
    expect((await makeIntro(s.x, { videoId: "v1" })).state).toBe("failed");
    expect(s.v().masterKey).toBe(live);
    expect(existsSync(s.at(live))).toBe(true);
    expect(s.deleted).toEqual(["u/u1/v/v1/master-intro.mp4"]);
  }, 60_000);

  it("title text: tags and emoji go, long names get two even lines", () => {
    expect(titleLines("[\u{1F389}UPD 4] Pet Hatch Simulator (BETA)")).toEqual(["Pet Hatch", "Simulator"]);
    expect(titleLines("Obby but You're a Banana")).toEqual(["Obby but", "You're a Banana"]);
    expect(titleLines("[HORROR]")).toEqual(["HORROR"]);
    expect(titleLines("\u{1F525}\u{1F525}")).toEqual(["My game"]);
  });
  it("the learning loop knows the title comes first", () => {
    const tl = timeline({ ...recipe, introS: TITLE_S });
    expect(tl.shots[0]!.startS).toBe(TITLE_S);
    expect(tl.lines[0]).toMatchObject({ role: "intro title", startS: 0 });
  });
});

it("a game's saved settings count only as far as the plan goes", async () => {
  for (const [plan, perDay, introTemplate] of [[null, 1, false], ["cheap", 1, true], ["studio", 3, true]] as const) {
    const row = { name: "G", user_id: "u", profile: { contentSettings: { introTemplate: true } }, game_post_settings: { per_day: 3 } };
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }) };
    const db = makeDb({ from: () => q, rpc: async () => ({ data: plan ? [{ plan }] : [], error: null }) } as never);
    expect(await db.getGamePosting("g")).toMatchObject({ perDay, introTemplate });
  }
});
