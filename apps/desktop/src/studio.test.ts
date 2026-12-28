import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createReader, DISK_FULL, fitRecipeBody, friendlyError, outOfVideos, STUDIO_GONE, pickStudio, pollLink, recipeFacts, stepState, WrongPlaceError } from "./studio";

const list = (...s: object[]) => JSON.stringify({ studios: s });
const game = { name: "Tycoon", placeId: 5, universeId: 9 };

it("running out of videos is a plain sentence, not a failure", () => {
  const e = 'http 402: {"error":"no_videos_left"}';
  expect(outOfVideos(e)).toBe(true);
  expect(friendlyError(e)).toBe("You have no videos left. Get more on the website.");
  expect(outOfVideos("http 500: {}")).toBe(false);
});

describe("pickStudio", () => {
  it("none open: says both reasons", () => expect(() => pickStudio(list(), game)).toThrow(/Open your game in Studio\..*turn on Studio MCP/));
  it("matches universe, then place", () => {
    expect(pickStudio(list({ id: "a", mode: "Edit", placeId: 1 }, { id: "b", mode: "Edit", universeId: 9 }), game).id).toBe("b");
    expect(pickStudio(list({ id: "a", mode: "Edit", placeId: 1 }, { id: "c", mode: "Edit", placeId: 5 }), game).id).toBe("c");
  });
  it("single local file", () => expect(pickStudio(list({ id: "a", mode: "Edit", file: "x.rbxl" }), game).id).toBe("a"));
  it("wrong place", () => {
    const t = list({ id: "a", name: "Other", mode: "Edit", placeId: 1 });
    expect(() => pickStudio(t, game)).toThrow(WrongPlaceError);
    expect(() => pickStudio(t, game)).toThrow('Studio has "Other" open, but you picked "Tycoon". Open Tycoon in Studio, or film what is open.');
    expect(pickStudio(t, game, true).id).toBe("a");
  });
  it("play mode", () => expect(() => pickStudio(list({ id: "a", mode: "Play", placeId: 5 }), game)).toThrow("Stop the play test"));
});

describe("reader", () => {
  const L = (o: object) => `12:00 [BLOXREEL] ${JSON.stringify(o)}`;
  it("keeps only its run, dedupes events, tracks stats", () => {
    const r = createReader(7);
    const ev = { type: "event", run: 7, t: 3, kind: "rare", strength: 0.9, detail: "x" };
    const text = [
      L({ type: "state", run: 7, t: 1, ready: true, busy: false, pos: [0, 0, 0], poi: [], btn: [], actions: [], stats: [{ n: "Coins", v: 1 }] }),
      L({ type: "state", run: 7, t: 5, ready: true, busy: true, pos: [0, 0, 0], poi: [], btn: [], actions: [], stats: [{ n: "Coins", v: 9 }] }),
      L({ type: "state", run: 8, t: 9, ready: false, busy: false, pos: [0, 0, 0] }), L(ev), L(ev),
      L({ type: "press", run: 7, t: 4, id: 2, x: 10, y: 20, text: "Play" }), "noise",
    ].join("\n");
    const a = r.feed(text);
    expect(a.state?.t).toBe(5);
    expect(a.events).toHaveLength(1);
    expect(a.presses).toHaveLength(1);
    expect(r.feed(text).presses).toHaveLength(0);
    expect(r.facts()).toEqual([{ name: "Coins", from: 1, to: 9 }]);
    expect(r.feed(L({ type: "done", run: 7, t: 6, reason: "timeout" })).done).toBe("timeout");
  });
});

describe("the lines director.luau really prints", () => {
  const src = readFileSync(new URL("../../../packages/director/src/director.luau", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  /** Runs one Luau `a .. b .. c` expression: literals stay, every call or variable becomes a sample value. */
  const print = (expr: string, vars: Record<string, string> = {}) => "[BLOXREEL]" + expr.replace(/\s*\n\s*/g, " ").split(" .. ").map((part) => {
    const lit = /^(['"])(.*)\1$/.exec(part.trim());
    if (lit) return lit[2];
    const [, fn, arg] = /^([\w.]+)(?:\((.*)\))?$/.exec(part.trim())!;
    if (fn === "head") return `{"type":${arg},"run":3`;
    return { num: "1.25", int: "-12", str: '"it\'s 1.2K"', tostring: "true", "table.concat": vars[arg?.split(",")[0] ?? ""] }[fn!] ?? vars[fn!] ?? "word";
  }).join("");
  const exprs = (type: string) => [...src.matchAll(/^(\t*)line\((head\(.*)\)$|^(\t*)line\(\n([\s\S]*?)\n\3\)$/gm)].map((m) => (m[2] ?? m[4])!.trim()).filter((e) => e.startsWith(`head("${type}")`));
  const feed = (type: string, vars?: Record<string, string>) => { const found = exprs(type); expect(found.length).toBeGreaterThan(0); return found.map((e) => createReader(3).feed(`12:00 ${print(e, vars)}`)); };
  it("event, shot, press and done", () => {
    expect(feed("event")[0]!.events).toEqual([{ t: 1.25, kind: "word", strength: 1.25, detail: "it's 1.2K" }]);
    expect(feed("shot")[0]!.shots).toEqual([{ t: 1.25, name: "word", hud: true }]);
    expect(feed("press")[0]!.presses).toEqual([{ id: -12, x: -12, y: -12, text: "it's 1.2K" }]);
    expect(feed("done").map((r) => r.done)).toEqual(["not_playing", "not_client", "it's 1.2K"]);
  });
  it("state with its lists", () => {
    const item = (start: string) => print(src.split("\n").find((l) => l.includes(`'${start}`))!.replace(/^.*?(?='\{")/, "").replace(/(" ?\}")\)$/, "$1")).slice("[BLOXREEL]".length);
    const s = feed("state", { parts: item('{"id":'), btns: item('{"i":'), acts: '"look"', sts: item('{"n":') })[0]!.state!;
    expect(s).toMatchObject({
      t: 1.25, ready: true, pos: [-12, -12, -12], poi: [{ id: -12, kind: "it's 1.2K", dist: -12, name: "it's 1.2K" }],
      btn: [{ i: -12, text: "it's 1.2K" }], actions: ["look"], stats: [{ n: "it's 1.2K", v: "it's 1.2K" }],
    });
  });
});

it("a busy game stays inside the server's limits, changed stats first, one per name", () => {
  const stats = (v: number) => [...Array.from({ length: 50 }, (_, i) => ({ n: `stat${i}`, v: i === 49 ? v : 0 })), { n: "stat49", v }, { n: "x".repeat(60), v: "y".repeat(60) }];
  const state = (t: number, v: number) => `[BLOXREEL]${JSON.stringify({ type: "state", run: 1, t, ready: true, busy: false, pos: [0, 0, 0], poi: [], actions: [], stats: stats(v), btn: Array.from({ length: 20 }, (_, i) => ({ i, text: "b".repeat(90) })) })}`;
  const r = createReader(1);
  const s = r.feed(`${state(1, 1)}\n${state(2, 5)}`).state!;
  const step = stepState(s, r.facts(), 2000);
  expect([step.buttons.length, step.buttons[0]!.length, step.stats.length, step.moments]).toEqual([8, 60, 12, 1000]);
  expect(step.stats[0]).toEqual({ n: "stat49", v: 5 });
  expect(new Set(step.stats.map((x) => x.n)).size).toBe(12);
  const f = recipeFacts([{ name: "x".repeat(60), from: true, to: "y".repeat(60) }, ...r.facts()], 9999);
  expect(f.stats).toHaveLength(40);
  expect(f.stats[0]).toEqual({ name: "x".repeat(40), from: "true", to: "y".repeat(40) });
  expect(f.seconds).toBe(3600);
});

describe("friendlyError", () => {
  it("revise_first ends the batch with the website sentence", () => {
    const e = 'http 409: {"error":"revise_first"}';
    expect(outOfVideos(e)).toBe(true);
    expect(friendlyError(e)).toBe("Your free video is ready. Tell us on the website what to change and we make the next version.");
  });
  it("shows the server's sentence while the free video is still being made", () => {
    const e = 'http 409: {"error":"Your free video is still being made. Give it a few minutes, then try again."}';
    expect(outOfVideos(e)).toBe(false);
    expect(friendlyError(e)).toBe("Your free video is still being made. Give it a few minutes, then try again.");
  });
  it("maps server errors", () => {
    expect(friendlyError('http 402: {"error":"no_videos_left"}')).toMatch(/no videos left/);
    expect(friendlyError('http 403: {"error":"blocked"}')).toMatch(/blocked/);
    expect(friendlyError('http 404: {"error":"no_game"}')).toMatch(/game was not found/);
    expect(friendlyError("http 429: {}")).toMatch(/Slow down/);
    expect(friendlyError("http 503: {}")).toMatch(/paused/);
    expect(friendlyError("network: boom")).toBe("No internet connection. Check it and try again.");
    expect(friendlyError('http 400: {"error":"Pick a longer clip."}')).toBe("Pick a longer clip.");
    expect(friendlyError('http 400: {"error":"bad_x"}')).toBe("Something went wrong.");
    expect(friendlyError(new Error("ffmpeg failed (Some(1)): x"))).toBe("Something went wrong.");
    expect(friendlyError(new Error("Open your game in Roblox Studio first."))).toBe("Open your game in Roblox Studio first.");
  });
});

describe("fitRecipeBody", () => {
  it("drops third jpegs then low-score frames", () => {
    const f = (id: string, score: number) => ({ momentId: id, score, jpegs: ["a".repeat(100), "b".repeat(100), "c".repeat(100)] });
    const frames = [f("lo", 1), f("hi", 9)];
    expect(fitRecipeBody("v", frames, [], 1e6).frames[0]!.jpegs).toHaveLength(3);
    expect(fitRecipeBody("v", frames, [], 450).frames[0]!.jpegs).toHaveLength(2);
    const small = fitRecipeBody("v", frames, [], 300);
    expect(small.frames.map((x) => x.momentId)).toEqual(["hi"]);
  });
  it("keeps the 12 best frame sets, in their order", () => {
    const frames = [5, 0, 9, 1, 8, 7, 6, 12, 11, 10, 4, 3, 2, 13].map((score) => ({ momentId: `m${score}`, score, jpegs: ["a"] }));
    expect(fitRecipeBody("v", frames, []).frames.map((x) => x.momentId)).toEqual(frames.filter((f) => f.score >= 2).map((f) => f.momentId));
  });
});

it("a blocked ffmpeg is shown whole, a full disk is said plainly", () => {
  const blocked = "Your antivirus or Windows blocked ffmpeg.exe in C:\\a b\\{x}. Allow it in Windows Security > Protection history, or reinstall BloxReel. No video was used up.";
  expect(friendlyError(blocked)).toBe(blocked);
  expect(friendlyError("There is not enough space on the disk. (os error 112)")).toBe(DISK_FULL);
  expect(friendlyError("ffmpeg failed (Some(1)): av_interleaved_write_frame(): No space left on device")).toBe(DISK_FULL);
});

it("sign-in polling: a lost connection is ignored until the code runs out", async () => {
  const answers = ["network: down", "slow_down", "approved"], waits: number[] = [];
  const poll = async () => { const a = answers.shift()!; if (a.startsWith("network")) throw a; return a; };
  expect(await pollLink(poll, 5, 60_000, () => false, async (ms) => void waits.push(ms))).toBe("approved");
  expect(waits).toEqual([5, 5, 5005]);
  expect(await pollLink(async () => { throw "network: down"; }, 1, 0, () => false, async () => {})).toBe("expired");
  await expect(pollLink(async () => { throw "http 500: x"; }, 1, 60_000, () => false, async () => {})).rejects.toBe("http 500: x");
});

it("the chosen Studio was closed: never another one, even forced", () => {
  const text = JSON.stringify({ studios: [{ id: "other", mode: "Edit" }] });
  expect(() => pickStudio(text, { name: "g", placeId: null, universeId: 0, studioId: "mine" }, true)).toThrow(STUDIO_GONE);
});
