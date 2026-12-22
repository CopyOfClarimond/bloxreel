/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ scan: vi.fn(), kill: "none", game: null as any, video: null as any, writes: [] as any[], messages: [] as string[] }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: (m: string) => h.messages.push(m) }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({ KILL_SWITCH: "" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => h.kill }));
vi.mock("@/lib/server/scan", () => ({ runScan: h.scan }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const b: any = { select: () => b, eq: () => b, not: () => b, order: () => b, limit: () => b, update: (patch: any) => { h.writes.push({ t, patch }); return b; }, maybeSingle: async () => ({ data: t === "games" ? h.game : h.video }), then: (r: any) => Promise.resolve({ data: t === "videos" ? [{ recipe: { hookText: "Used premise" } }] : null }).then(r) };
      return b;
    },
  }),
}));
import { POST } from "./route";

const G = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222";
const index = { game: "G", scripts: [{ path: "A.B", cls: "ModuleScript" }], remotes: [], hits: [{ path: "A.B", line: 1, text: "RollOdds = 10000" }] };
const post = async (b: object) => { const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ gameId: G, videoId: V, ...b }) })); return { status: r.status, json: await r.json() }; };
beforeEach(() => { h.scan.mockReset(); h.kill = "none"; h.game = { id: G, profile: { genre: "sim" } }; h.video = { id: V, status: "reserved" }; h.writes = []; h.messages = []; });

describe("POST /api/games/scan", () => {
  it("stores only the highlights, next to the rest of the profile, never the code", async () => {
    h.scan.mockResolvedValue([{ id: "time" }]);
    const r = await post({ step: "highlights", index, sources: [{ path: "A.B", text: "local privateCode = 1" }] });
    expect(r).toEqual({ status: 200, json: { highlights: [{ id: "time" }] } });
    expect(h.writes[0].patch.profile).toMatchObject({ genre: "sim", highlights: { list: [{ id: "time" }], scripts: ["A.B"] } });
    expect(JSON.stringify(h.writes)).not.toContain("privateCode");
  });
  it("{} when there is no AI or it fails, and the error text (it may quote code) is not reported", async () => {
    h.scan.mockResolvedValue(null);
    expect(await post({ step: "pick", index })).toEqual({ status: 200, json: {} });
    h.scan.mockRejectedValue(new Error("bad: local privateCode = 1"));
    expect(await post({ step: "highlights", index, sources: [] })).toEqual({ status: 200, json: {} });
    expect(h.messages.join()).not.toContain("privateCode");
    expect(h.writes).toEqual([]);
  });
  it("needs the user's game, a reserved video, AI allowed and no kill switch", async () => {
    h.video = { id: V, status: "ready" };
    expect((await post({ step: "pick", index })).status).toBe(409);
    h.video = null;
    expect((await post({ step: "pick", index })).status).toBe(409);
    h.game = null;
    expect((await post({ step: "pick", index })).status).toBe(404);
    h.game = { id: G, profile: { contentSettings: { allowAi: false } } }; h.video = { id: V, status: "reserved" };
    expect(await post({ step: "pick", index })).toEqual({ status: 200, json: {} });
    h.kill = "batches";
    expect((await post({ step: "pick", index })).status).toBe(503);
    expect(h.scan).not.toHaveBeenCalled();
  });
  it("a game scanned less than 14 days ago is answered from the database", async () => {
    const list = [{ id: "time", title: "t", whyExciting: "", oneIn: 10000, evidence: { script: "A", line: 1, quote: "" }, whatTheViewerSees: "", seconds: 3, camera: "game", group: "a", steps: [{ do: "wait", seconds: 1 }] }];
    const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
    h.game = { id: G, profile: { highlights: { at: ago(3), list } } };
    expect((await post({ step: "pick", index })).json.highlights[0].id).toBe("time");
    expect(h.scan).not.toHaveBeenCalled();
    h.game = { id: G, profile: { highlights: { at: ago(20), list } } };
    h.scan.mockResolvedValue({ scripts: ["A.B"], searches: [] });
    expect((await post({ step: "pick", index })).json.scripts).toEqual(["A.B"]);
  });
  it("plan: asks past a stored scan, adds used premises to avoid, stores nothing", async () => {
    const list = [{ id: "time", title: "t", whyExciting: "", oneIn: 10000, evidence: { script: "A", line: 1, quote: "" }, whatTheViewerSees: "", seconds: 3, camera: "game", group: "a", steps: [{ do: "wait", seconds: 1 }] }];
    h.game = { id: G, profile: { highlights: { at: new Date().toISOString(), list, scripts: ["A.B"] } } };
    expect((await post({ step: "pick", index })).json.scripts).toEqual(["A.B"]);
    h.scan.mockResolvedValue([{ id: "story" }]);
    const b = { step: "plan", index, sources: [], highlights: list, count: 2, avoid: ["mine"] };
    expect(await post(b)).toEqual({ status: 200, json: { plans: [{ id: "story" }] } });
    expect(h.scan.mock.calls[0]![0]).toBe("plan");
    expect(h.scan.mock.calls[0]![1].avoid).toEqual(["mine", "Used premise"]);
    expect(h.writes).toEqual([]);
    h.scan.mockResolvedValue(null);
    expect((await post(b)).json).toEqual({});
  });
  it("see: asks past a stored scan, stores nothing, {} without AI", async () => {
    h.game = { id: G, profile: { highlights: { at: new Date().toISOString(), list: [] } } };
    const b = { step: "see", what: "a tower", result: "eight floors", stills: ["/9j/AAAA"] };
    h.scan.mockResolvedValue({ shown: false, why: "an empty lot" });
    expect(await post(b)).toEqual({ status: 200, json: { shown: false, why: "an empty lot" } });
    expect(h.scan.mock.calls[0]!.slice(0, 2)).toEqual(["see", { what: "a tower", result: "eight floors", stills: ["/9j/AAAA"] }]);
    expect(h.writes).toEqual([]);
    h.scan.mockResolvedValue(null);
    expect((await post(b)).json).toEqual({});
    expect((await post({ ...b, stills: [] })).status).toBe(400);
  });
  it("400 for too many scripts, a bad step or a forbidden step inside a repair", async () => {
    expect((await post({ step: "pick", index: { ...index, scripts: Array.from({ length: 801 }, () => index.scripts[0]) } })).status).toBe(400);
    expect((await post({ step: "run", code: "x" })).status).toBe(400);
    const highlight = { id: "a", title: "t", whyExciting: "", oneIn: null, evidence: { script: "A", line: 1, quote: "" }, whatTheViewerSees: "", seconds: 3, camera: "game", group: "a", steps: [{ do: "fire_server", remote: "A.PurchaseRobux", args: [] }] };
    expect((await post({ step: "repair", highlight, measured: "", errors: [], sources: [], stills: [] })).status).toBe(400);
  });
});
