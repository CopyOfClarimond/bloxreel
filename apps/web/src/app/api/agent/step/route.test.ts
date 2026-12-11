import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ brain: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: true, serverEnv: () => ({ KILL_SWITCH: "" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/server/hooks", () => ({ runBrain: h.brain }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
import { POST } from "./route";

const V = "11111111-1111-4111-8111-111111111111";
const state = { nearby: [{ name: "Chest", kind: "interactable", distance: 12 }], lastActions: [], moments: 0, elapsedS: 3 };
const req = (b: unknown) => new Request("http://x/api/agent/step", { method: "POST", body: JSON.stringify(b) });

beforeEach(() => h.brain.mockReset());

describe("POST /api/agent/step", () => {
  it("passes a real DirectorAction through as { result }", async () => {
    h.brain.mockResolvedValue({ kind: "walk_to", target: "Chest" });
    const r = await POST(req({ videoId: V, state }));
    expect(await r.json()).toEqual({ result: { kind: "walk_to", target: "Chest" } });
    expect(h.brain.mock.calls[0]![1]).toMatchObject({ state, allowed: ["walk_to", "interact", "jump", "camera", "wait", "stop"] });
  });
  it("demo brain output (no kind) becomes a harmless wait", async () => {
    h.brain.mockResolvedValue({ commands: [] });
    expect(await (await POST(req({ videoId: V, state }))).json()).toEqual({ result: { kind: "wait", seconds: 1 } });
  });
  it("state may come as the last toolResults entry", async () => {
    h.brain.mockResolvedValue({ kind: "stop" });
    expect((await POST(req({ videoId: V, toolResults: [1, state] }))).status).toBe(200);
  });
  it("400 on a missing or malformed state; brain not called", async () => {
    expect((await POST(req({ videoId: V }))).status).toBe(400);
    expect((await POST(req({ videoId: V, state: { ...state, nearby: "x" } }))).status).toBe(400);
    expect(h.brain).not.toHaveBeenCalled();
  });
});
