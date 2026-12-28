/* eslint-disable @typescript-eslint/no-explicit-any */
import { AI_CAPS_USD, LIMITS } from "@bloxreel/shared";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ hold: [] as any[], holdArgs: undefined as any, inserts: [] as any[], deleted: [] as any[], create: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@bloxreel/brain", async (orig) => ({ ...(await orig<object>()), anthropicClient: () => ({ messages: { create: h.create } }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: async (_: string, args: any) => { h.holdArgs = args; return { data: h.hold, error: null }; },
    from: () => ({
      // Like Supabase: nothing is sent until someone waits for it.
      insert: (x: any) => ({ then: (res: any, rej: any) => Promise.resolve().then(() => { h.inserts.push(x); return { error: null }; }).then(res, rej) }),
      delete: () => ({ eq: async (_: string, id: number) => { h.deleted.push([id, h.inserts.length]); return { error: null }; } }),
    }),
  }),
}));
import { runBrain } from "./hooks";

const input = { state: { nearby: [], buttons: [], stats: [], lastActions: [], moments: 0, elapsedS: 1 } };
const run = () => runBrain("director", input, "u", "v");
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  h.hold = [{ hold_id: 9, left_usd: "0.6" }]; h.inserts = []; h.deleted = []; h.create.mockReset();
  h.create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ plan: "p", kind: "jump", target: "", style: "", seconds: 0 }) }], usage: { input_tokens: 1000, output_tokens: 100 } });
});

it("runs, and the spend really reaches the database", async () => {
  expect(await run()).toEqual({ action: { kind: "jump" }, plan: "p" });
  expect(h.inserts).toHaveLength(1);
  expect(h.inserts[0]).toMatchObject({ user_id: "u", video_id: "v", model: "claude-haiku-5-5", tokens_in: 1000 });
});
it("records the spend of a failed call too", async () => {
  h.create.mockResolvedValue({ stop_reason: "refusal", content: [], usage: { input_tokens: 1000 } });
  await expect(run()).rejects.toThrow();
  expect(h.inserts).toHaveLength(1);
  expect(h.deleted).toEqual([[9, 1]]);
});
it("the booked budget is released only after the real cost is stored", async () => {
  await run();
  expect(h.deleted).toEqual([[9, 1]]);
});
it("no call when the database books nothing (cap reached, blocked); the day cap never depends on an env var being set", async () => {
  h.hold = [];
  vi.stubEnv("AI_DAILY_ALERT_USD", "");
  expect(await run()).toBeNull();
  expect(h.create).not.toHaveBeenCalled();
  expect(h.holdArgs).toMatchObject({ p_user: "u", p_video: "v", p_video_cap: LIMITS.agentMaxUsdPerVideo, p_caps: AI_CAPS_USD, p_day_cap: 100 });
});
it("no key: null", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  expect(await run()).toBeNull();
});
