/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const env = { KILL_SWITCH: "" as string };
const h = vi.hoisted(() => ({
  limit: vi.fn(async () => ({ ok: true, retryAfterS: 0 })),
  requireDevice: vi.fn(async (): Promise<{ deviceId: string; userId: string } | null> => ({ deviceId: "d", userId: "u" })),
  setting: { value: "none" as string | null },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/ratelimit", () => ({ limit: h.limit }));
vi.mock("@/lib/server/device", () => ({ requireDevice: h.requireDevice }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.setting.value ? { value: h.setting.value } : null }) }) }) }) }),
}));
import { desktopRoute, killSwitch, resetKillCache } from "./guard";

const schema = z.object({ n: z.number() });
const mk = (opts: Partial<Parameters<typeof desktopRoute>[0]> = {}) =>
  desktopRoute({ schema, limit: "api", handler: ({ body, dev }: any) => Response.json({ n: body.n, dev }), ...opts } as never);
const post = (body: unknown, raw?: string) => new Request("http://x/api", { method: "POST", body: raw ?? JSON.stringify(body) });

beforeEach(() => {
  h.limit.mockClear();
  env.KILL_SWITCH = "";
  h.setting.value = "none";
  h.limit.mockResolvedValue({ ok: true, retryAfterS: 0 });
  h.requireDevice.mockResolvedValue({ deviceId: "d", userId: "u" });
  resetKillCache();
});

describe("desktopRoute", () => {
  it("happy path hands over the parsed body", async () => {
    const r = await mk()(post({ n: 2 }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ n: 2, dev: null });
  });
  it("400 on bad body and on broken JSON", async () => {
    expect((await mk()(post({ n: "x" }))).status).toBe(400);
    expect((await mk()(post(null, "{nope"))).status).toBe(400);
  });
  it("413 when body is over maxBytes", async () => {
    expect((await mk({ maxBytes: 5 })(post({ n: 1000000 }))).status).toBe(413);
  });
  it("401 without a valid device, and the limiter is not touched", async () => {
    h.requireDevice.mockResolvedValue(null);
    expect((await mk({ device: true })(post({ n: 1 }))).status).toBe(401);
    expect(h.limit).not.toHaveBeenCalled();
  });
  it("device routes rate limit per user, 429 carries Retry-After", async () => {
    h.limit.mockResolvedValue({ ok: false, retryAfterS: 42 });
    const r = await mk({ device: true })(post({ n: 1 }));
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("42");
    expect(h.limit).toHaveBeenCalledWith("api", "u");
  });
  it("500 and no leak when the handler throws", async () => {
    const r = await mk({ handler: () => { throw new Error("secret detail"); } })(post({ n: 1 }));
    expect(r.status).toBe(500);
    expect(JSON.stringify(await r.json())).not.toContain("secret");
  });
});

describe("kill switch", () => {
  it("env wins, 'all' blocks every desktop route", async () => {
    env.KILL_SWITCH = "all";
    expect((await mk()(post({ n: 1 }))).status).toBe(503);
  });
  it("db value is used when env is empty, and cached", async () => {
    h.setting.value = "all";
    expect(await killSwitch(1000)).toBe("all");
    h.setting.value = "none";
    expect(await killSwitch(1000 + 5_000)).toBe("all"); // cached
    expect(await killSwitch(1000 + 20_000)).toBe("none");
  });
  it("junk db value means none", async () => {
    h.setting.value = "banana";
    expect(await killSwitch()).toBe("none");
  });
});
