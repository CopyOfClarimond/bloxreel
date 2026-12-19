import { describe, expect, it } from "vitest";
import { HighlightSchema, type Highlight, type HighlightCache } from "@bloxreel/shared";
import { collectIndex, fingerprint, parseGrep, pickForVideo, pickStars, playHighlight, readSources, runSteps, scanGame, spanLabel, StepError, worked } from "./highlights";

const H = (id: string, oneIn: number | null, over: Partial<Highlight> = {}): Highlight => HighlightSchema.parse({
  id, title: id, whyExciting: "w", oneIn, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 2, camera: "game", group: "throws",
  steps: [{ do: "fire_client", remote: "ReplicatedStorage.Net.Event", args: ["Active", [{ $: "recorded", id: "throw", set: { Rarest: true, "Plan.D": 5, At: { $: "serverNow", plus: 1 } } }]] }], ...over,
});
const cache = (hs: Highlight[], used: string[] = []): HighlightCache => ({ fingerprint: "f", used, highlights: hs.map((h) => ({ ...h, verified: false, note: "" })) });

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
    return { sent, clicks, trigger: async (s: any) => { sent.push(s); return answers[s.do] ?? "ok"; }, press: async (x: number, y: number) => void clicks.push([x, y]), wait: async () => {} };
  };
  it("records a real message and sends it again with the rare fields", async () => {
    const t = io({ press: "at 10 20", read: '{"Id":1,"Plan":{"D":1,"Hops":[1,2]},"UserId":7}' }), rec = new Map();
    await runSteps([{ do: "record", id: "throw", remote: "A.B", take: 2 }, { do: "press", text: "THROW" }, { do: "await", id: "throw", seconds: 2 }], t, rec);
    expect(t.clicks).toEqual([[10, 20]]);
    await runSteps(H("x", 5).steps, t, rec);
    expect(t.sent.at(-1).args[1]).toEqual([{ Id: 1, Plan: { D: 5, Hops: [1, 2] }, UserId: 7, Rarest: true, At: { $: "serverNow", plus: 1 } }]);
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
  it("asks once per game version, and no AI means no highlights", async () => {
    const steps: string[] = [];
    const api = async (b: any) => { steps.push(b.step); return b.step === "pick" ? { scripts: ["A.Config"], searches: [] } : { highlights: [H("x", 5)] }; };
    expect((await scanGame({ mcp, api, gameId: "g1", game: "G" }))!.highlights).toHaveLength(1);
    await scanGame({ mcp, api, gameId: "g1", game: "G" });
    expect(steps).toEqual(["pick", "highlights"]);
    expect(await scanGame({ mcp, api: async () => ({}), gameId: "g2", game: "G" })).toBeNull();
  });
});
