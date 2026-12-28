import { describe, expect, it } from "vitest";
import { FilmedPlanSchema, HighlightSchema, type Highlight, type HighlightCache } from "@bloxreel/shared";
import { leaveGameView, collectIndex, fingerprint, fromParts, loadCache, parseGrep, pickForVideo, pickStars, planStories, playHighlight, readSources, runSteps, saveCache, scanGame, SEARCHES, shotWorked, spanLabel, StepError, storyState, worked } from "./highlights";

const H = (id: string, oneIn: number | null, over: Partial<Highlight> = {}): Highlight => HighlightSchema.parse({
  id, title: id, whyExciting: "w", oneIn, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 2, camera: "game", group: "throws",
  steps: [{ do: "fire_client", remote: "ReplicatedStorage.Net.Event", args: ["Active", [{ $: "recorded", id: "throw", set: { Rarest: true, "Plan.D": 5, At: { $: "serverNow", plus: 1 } } }]] }], ...over,
});
const cache = (hs: Highlight[], used: string[] = []): HighlightCache => ({ fingerprint: "f", used, told: [], plans: [], scripts: [], highlights: hs.map((h) => ({ ...h, verified: false, note: "" })) });

describe("pickForVideo", () => {
  const all = [H("time", 10000), H("kraken", null, { group: "kraken" }), H("colossus", 1000), H("secret", 100)];
  it("takes the best unused one and climbs up to it", () => {
    expect(pickForVideo(cache(all))!.ladder.map((h) => h.id)).toEqual(["secret", "colossus", "time"]);
    expect(pickForVideo(cache(all, ["time"]))!.ladder.map((h) => h.id)).toEqual(["kraken"]);
    expect(pickForVideo(cache(all, ["time", "kraken"]))!.ladder.map((h) => h.id)).toEqual(["secret", "colossus"]);
    expect(pickForVideo(cache(all, ["time", "kraken", "colossus", "secret"]))!.star.id).toBe("time");
  });
  it("skips broken ones", () => {
    const c = cache(all);
    c.highlights[0]!.note = "broken";
    expect(pickForVideo(c)!.star.id).toBe("kraken");
    expect(pickForVideo(cache([]))).toBeNull();
  });
});

describe("pickStars", () => {
  const all = [H("time", 10000), H("kraken", null, { group: "kraken" }), H("colossus", 1000), H("secret", 100)];
  it("gives distinct stars, at most g", () => {
    const c = cache(all);
    const s = pickStars(c, 3).map((p) => p.star.id);
    expect(s).toHaveLength(3);
    expect(new Set(s).size).toBe(3);
    expect(c.used).toEqual([]);
  });
  it("gives fewer when the game has fewer, and skips broken", () => {
    const c = cache(all);
    c.highlights[0]!.note = "broken";
    expect(pickStars(c, 7).map((p) => p.star.id).sort()).toEqual(["colossus", "kraken", "secret"]);
  });
});

describe("running steps", () => {
  const io = (answers: Record<string, string> = {}) => {
    const sent: any[] = [], clicks: number[][] = [];
    return { sent, clicks, trigger: async (s: any) => { sent.push(s); return answers[s.do] ?? "ok"; }, press: async (x: number, y: number) => void clicks.push([x, y]), wait: async () => {}, play: async (s: number) => void sent.push({ played: s }) };
  };
  it("records a real message and sends it again with the rare fields", async () => {
    const t = io({ press: "at 10 20", read: '{"Id":1,"Plan":{"D":1,"Hops":[1,2]},"UserId":7}' }), rec = new Map();
    await runSteps([{ do: "record", id: "throw", remote: "A.B", take: 2 }, { do: "press", text: "THROW" }, { do: "await", id: "throw", seconds: 2 }], t, rec);
    expect(t.clicks).toEqual([[10, 20]]);
    await runSteps(H("x", 5).steps, t, rec);
    expect(t.sent.at(-1).args[1]).toEqual([{ Id: 1, Plan: { D: 5, Hops: [1, 2] }, UserId: 7, Rarest: true, At: { $: "serverNow", plus: 1 } }]);
  });
  it("play stays on this PC, prompt goes to Studio", async () => {
    const t = io();
    await runSteps([{ do: "play", seconds: 4 }, { do: "prompt", text: "Cook" }], t, new Map());
    expect(t.sent).toEqual([{ played: 4 }, { do: "prompt", text: "Cook" }]);
  });
  it("stops with a reason", async () => {
    await expect(runSteps([{ do: "press", text: "X" }], io({ press: "error: no button" }), new Map())).rejects.toThrow(StepError);
    await expect(runSteps([{ do: "await", id: "a", seconds: 1 }], io({ read: "none" }), new Map())).rejects.toThrow("never sent");
    const p = await playHighlight(H("x", 5), io(), new Map(), () => 0);
    expect(p).toMatchObject({ works: false, error: expect.stringContaining("nothing recorded") });
  });
  it("judges by what changed on screen", () => {
    expect(worked("added=3 camera=0.0 guis=0 bars=0.000")).toBe(false);
    expect(worked("added=3 camera=12.0 guis=0 bars=0.110")).toBe(true);
    expect(worked("added=400 camera=0.0 guis=0 bars=0.000")).toBe(true);
  });
  it("labels never break the note format", () => expect(spanLabel(H("x", 10000, { gameName: "A; B" }))).toBe("RARE 1 in 10,000: A, B"));
  it("only real odds are rare", () => expect(spanLabel(H("x", null))).toMatch(/^PLANNED /));
});

describe("stories", () => {
  const t = true, f = false;
  it("good: the last shot and 60%, at least 3; bad as soon as that cannot happen", () => {
    expect(storyState([], 5)).toBe("open");
    expect(storyState([f, f], 5)).toBe("open");
    expect(storyState([f, f, f], 5)).toBe("bad");
    expect(storyState([f], 3)).toBe("bad");
    expect(storyState([t, f, t, f, t], 5)).toBe("good");
    expect(storyState([t, t, t, t, f], 5)).toBe("bad");
  });
  it("judges a planned shot by what was expected", () => {
    const quiet = "added=1 camera=0.0";
    expect(shotWorked("none", quiet, false)).toBe(true);
    expect(shotWorked("change", quiet, false)).toBe(false);
    expect(shotWorked("change", quiet, true)).toBe(true);
    expect(shotWorked("change", "added=5 camera=0.0", false)).toBe(true);
    expect(shotWorked("camera", "added=500 camera=0.0", true)).toBe(false);
    expect(shotWorked("camera", "added=0 camera=1.0", false)).toBe(true);
  });
  it("plans until the cache has enough, keeps the good ones, asks no more than needed", async () => {
    const mcp = async (tool: string, a: Record<string, unknown>) => tool === "script_read" ? "     1→return {}" : a.instance_type === "LuaSourceContainer" ? JSON.stringify([{ fullPath: "A.Config" }]) : tool === "script_grep" ? "" : "[]";
    const shot = { ...H("x", null), steps: [{ do: "play", seconds: 2 }] };
    let n = 0;
    const bodies: any[] = [];
    const api = async (b: any) => {
      if (b.step === "pick") return { scripts: ["A.Config"], searches: [] };
      if (b.step === "highlights") return { highlights: [] };
      bodies.push(b);
      return { plans: n < 2 ? [{ id: `p${++n}`, remake: "catch", premise: `P${n}`, goal: "", problem: "", result: "", shots: [shot, shot, shot] }, { id: "bad" }] : [] };
    };
    await scanGame({ mcp, api, gameId: "s1", game: "G" });
    expect(loadCache("s1")!.scripts).toEqual(["A.Config"]);
    await planStories({ mcp, api, gameId: "s1", game: "G", need: 5 });
    expect(bodies.map((b) => [b.count, b.avoid])).toEqual([[5, []], [4, ["P1"]], [3, ["P1", "P2"]]]);
    expect(loadCache("s1")!.plans.map((p) => p.id)).toEqual(["p1", "p2"]);
    saveCache("s1", { ...loadCache("s1")!, told: ["OLD"] });
    await planStories({ mcp, api, gameId: "s1", game: "G", need: 3 });
    expect(bodies.at(-1).avoid).toEqual(["OLD", "P1", "P2"]);
    bodies.length = 3;
    await planStories({ mcp, api, gameId: "s1", game: "G", need: 2 });
    n = 1;
    await planStories({ mcp, api, gameId: "s1", game: "G", need: 4 }); // 3 of 4: one call, the spare is not chased
    await planStories({ mcp, api, gameId: "none", game: "G", need: 2 });
    expect(bodies).toHaveLength(4);
  });
});

describe("what a step may do", () => {
  it.each([
    { do: "fire_client", remote: "ReplicatedStorage.PurchaseEvent", args: [] }, { do: "fire_client", remote: "a:Destroy()", args: [] },
    { do: "fire_server", remote: "ServerStorage.PlayerDataStore", args: [] }, { do: "set_attribute", name: "Banned", value: 1 }, { do: "run", code: "x" },
    { do: "press", text: "Buy 100 Robux" }, { do: "wait", seconds: 9999 }, { do: "look", at: "Workspace.AdminRoom" },
  ])("refuses %j", (step) => expect(HighlightSchema.shape.steps.safeParse([step]).success).toBe(false));
});

describe("the scan", () => {
  const grep = "Path: A.Config | Line: 12 | \tRollOdds = 10000,\nPath: A.AdminPage | Line: 1 | Odds\nnoise";
  const mcp = async (tool: string, a: Record<string, unknown>) => tool === "script_grep" ? (a.query === "Odds" ? grep : "") : tool === "script_read" ? "     1→return {}\n     2→-- upvalues: x" :
    a.instance_type === "LuaSourceContainer" ? JSON.stringify([{ fullPath: "A.Config", className: "ModuleScript" }, { fullPath: "X._Index.lib", className: "ModuleScript" }]) : "[]";
  it("collects paths and lines, without libraries and admin tools", async () => {
    expect(parseGrep(grep)).toEqual([{ path: "A.Config", line: 12, text: "RollOdds = 10000," }]);
    const i = await collectIndex(mcp, "G");
    expect(i.scripts.map((s) => s.path)).toEqual(["A.Config"]);
    expect(fingerprint(i)).not.toBe(fingerprint({ ...i, hits: [] }));
    expect(await readSources(mcp, ["A.Config"], i)).toEqual([{ path: "A.Config", text: "     1→return {}" }]);
  });
  it("every search word gets its turn", async () => {
    const full = async (tool: string, a: Record<string, unknown>) => tool === "script_grep" ? Array.from({ length: 50 }, (_, n) => `Path: A.${String(a.query).replace(/ /g, "_")} | Line: ${n + 1} | x`).join("\n") : "[]";
    const i = await collectIndex(full, "G");
    expect(SEARCHES.at(-1)).toBe("IsStudio");
    expect(i.hits.some((h) => h.path === "A.IsStudio")).toBe(true);
    expect(i.hits).toHaveLength(700);
  });
  it("asks once per game version, and no AI means no highlights", async () => {
    const steps: string[] = [];
    const api = async (b: any) => { steps.push(b.step); return b.step === "pick" ? { scripts: ["A.Config"], searches: [] } : { highlights: [H("x", 5)] }; };
    expect((await scanGame({ mcp, api, gameId: "g1", game: "G" }))!.highlights).toHaveLength(1);
    await scanGame({ mcp, api, gameId: "g1", game: "G" });
    expect(steps).toEqual(["pick", "highlights"]);
    expect(await scanGame({ mcp, api: async () => ({}), gameId: "g2", game: "G" })).toBeNull();
  });
  it("free videos skip the search for rare moments once per game version, the first paid one does it", async () => {
    const steps: string[] = [];
    const api = async (b: any) => { steps.push(b.step); return b.step === "pick" ? { scripts: ["A.Config"], searches: [] } : { highlights: [H("x", 5)] }; };
    await scanGame({ mcp, api, gameId: "g9", game: "G", free: true });
    expect((await scanGame({ mcp, api, gameId: "g9", game: "G", free: true }))!.scripts).toEqual(["A.Config"]);
    expect(steps).toEqual(["pick"]);
    expect((await scanGame({ mcp, api, gameId: "g9", game: "G" }))!.highlights).toHaveLength(1);
    expect(steps).toEqual(["pick", "pick", "highlights"]);
  });
  it("asks again for a cache without scripts, and keeps what this PC learned", async () => {
    const print = fingerprint(await collectIndex(mcp, "G"));
    saveCache("g4", { fingerprint: print, used: ["x"], told: [], scripts: [], plans: [], highlights: [{ ...H("x", 5), verified: false, note: "broken" }] });
    let answer: object = { highlights: [H("x", 5)] };
    let asked = 0;
    const api = async () => { asked++; return answer; };
    expect((await scanGame({ mcp, api, gameId: "g4", game: "G" }))!.scripts).toEqual([]);
    answer = { highlights: [H("x", 5)], scripts: ["A.Config"] };
    const c = await scanGame({ mcp, api, gameId: "g4", game: "G" });
    expect(c).toMatchObject({ scripts: ["A.Config"], used: ["x"], plans: [], highlights: [{ note: "broken" }] });
    await scanGame({ mcp, api, gameId: "g4", game: "G" });
    expect(asked).toBe(2);
  });
  it("sends a search as plain text, not as a Luau pattern", async () => {
    const queries: unknown[] = [];
    const spy = async (tool: string, a: Record<string, unknown>) => { if (tool === "script_grep") queries.push(a.query); return mcp(tool, a); };
    const api = async (b: any) => b.step === "pick" ? { scripts: ["A.Config"], searches: ["Roll("] } : { highlights: [] };
    await scanGame({ mcp: spy, api, gameId: "g3", game: "G" });
    expect(queries).toContain("Roll%(");
  });
});

it("a view the last shot left open is left, or played to its end", async () => {
  const run = async (opensFor: { press?: string; plays?: number }) => {
    const did: string[] = []; let open = true, plays = 0;
    await leaveGameView({
      trigger: async (s: any) => {
        if (s.do === "hold") return open ? "ok game view" : "ok";
        did.push(s.text); return s.text === opensFor.press ? "at 5 5" : "error: no such button";
      },
      press: async () => { open = false; }, wait: async () => {},
      play: async () => { did.push("play"); if (++plays === opensFor.plays) open = false; },
    });
    return did;
  };
  expect(await run({ press: "Leave" })).toEqual(["Leave"]);
  expect(await run({ plays: 2 })).toEqual(["Leave", "Exit", "Close", "play", "play"]);
  expect(await run({})).toHaveLength(8); // never for ever
});

it("a failed highlight look keeps the scripts and is asked again", async () => {
  const steps: string[] = [];
  const mcp = async (tool: string, a: Record<string, unknown>) => tool === "script_read" ? "     1→return {}" : a.instance_type === "LuaSourceContainer" ? JSON.stringify([{ fullPath: "A.Config" }]) : tool === "script_grep" ? "" : "[]";
  const api = async (b: any) => { steps.push(b.step); return b.step === "pick" ? { scripts: ["A.Config"], searches: [] } : {}; };
  expect((await scanGame({ mcp, api, gameId: "f1", game: "G" }))!.scripts).toEqual(["A.Config"]);
  await scanGame({ mcp, api, gameId: "f1", game: "G" });
  expect(steps).toEqual(["pick", "highlights", "pick", "highlights"]);
});

it("a shot lasts as long as its play and wait steps, at most 50 s", async () => {
  const run = async (seconds: number) => {
    let t = 0;
    const io = { trigger: async () => "ok", press: async () => {}, wait: async (ms: number) => void (t += ms / 1000), play: async (s: number) => void (t += s) };
    return (await playHighlight(H("x", null, { steps: [{ do: "play", seconds }, { do: "wait", seconds: Math.min(seconds, 5) }, { do: "wait", seconds: seconds > 20 ? 20 : 0 }] }), io, new Map(), () => t)).t1;
  };
  expect(await run(5)).toBe(10);
  expect(await run(40)).toBe(65); // a play is kept to its end
});

it("a station whose view does not open is started once more, then given up", async () => {
  const run = async (opensAt: number) => {
    const did: string[] = [];
    const io = {
      trigger: async (s: any) => { if (s.do === "prompt") did.push("prompt"); return s.do === "hold" && did.filter((d) => d === "prompt").length >= opensAt ? "ok game view" : "ok"; },
      press: async () => {}, wait: async () => {}, play: async () => void did.push("play"),
    };
    const p = await playHighlight({ ...H("x", null, { steps: [{ do: "prompt", text: "Cook" }, { do: "play", seconds: 5 }] }), expect: "camera" } as any, io, new Map(), () => 0);
    return [did.join(" "), p.error];
  };
  expect(await run(1)).toEqual(["prompt play", undefined]);
  expect(await run(2)).toEqual(["prompt prompt play", undefined]);
  expect(await run(3)).toEqual(["prompt prompt", "the game's own view did not open"]);
});

describe("fromParts", () => {
  const plan = (id: string, filmed: boolean[]) => ({ remake: "", premise: id, goal: "g", problem: "p", result: "r", turn: "", facts: [1, 2, 3, 4, 5].map((n) => `${id}${n}`), shots: filmed.map((f, i) => ({ what: `${id}${i}`, filmed: f })) });
  it("joins the good shots, the fullest story first, and still says what is missing", () => {
    const r = fromParts([plan("a", [true, true, false]), plan("b", [true, true, true, false])])!;
    expect(r.premise).toBe("b");
    expect(r.shots.map((x) => `${x.what}${x.filmed ? "" : "!"}`)).toEqual(["b0", "b1", "b2", "a0", "a1", "b3!"]);
    expect(r.facts).toEqual(["b1", "a1", "b2", "a2", "b3", "a3"]);
    expect(FilmedPlanSchema.safeParse(r).success).toBe(true);
  });
  it("is nothing below three good shots", () => { expect(fromParts([plan("a", [true, false, false]), plan("b", [true, false])])).toBeNull(); expect(fromParts([])).toBeNull(); });
});
