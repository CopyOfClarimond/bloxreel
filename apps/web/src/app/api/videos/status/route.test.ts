import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({}) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none", resetKillCache: () => {} }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/r2", () => ({ signedGetUrl: async (k: string) => `https://signed/${k}` }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => {
    const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: h.row, error: null }) };
    return { from: () => b };
  },
}));
import { POST } from "./route";

const call = async () => {
  const r = await POST(new Request("http://x/api/videos/status", { method: "POST", body: JSON.stringify({ videoId: "11111111-1111-4111-8111-111111111111" }) }));
  return { code: r.status, body: await r.json() };
};
const row = (o: object) => { h.row = { status: "ready", error: null, is_trial: true, master_key: "MASTER", preview_key: "PREVIEW", ...o }; };
beforeEach(() => { h.row = null; });

describe("videos/status", () => {
  it("404 for a video that is not the caller's", async () => {
    expect((await call()).code).toBe(404);
  });
  it("gives the preview of a finished free video, never a master", async () => {
    row({});
    expect((await call()).body).toEqual({ status: "ready", error: null, isTrial: true, previewUrl: "https://signed/PREVIEW" });
    for (const o of [{ preview_key: null }, { is_trial: false }, { status: "validating" }]) {
      row(o);
      expect((await call()).body.previewUrl).toBeNull();
    }
  });
  it("a failed video answers in plain words", async () => {
    row({ status: "failed", error: "render crashed: ENOENT /tmp/x" });
    const { error } = (await call()).body;
    expect(error).toMatch(/credit is back/);
    expect(error).not.toMatch(/ENOENT/);
  });
});
