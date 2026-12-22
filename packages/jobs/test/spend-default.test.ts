import { afterEach, expect, it, vi } from "vitest";
import { cancelSubscription, realDeps } from "../src/deps.real";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("cancel: PADDLE_ENV must be set, a 404 counts as cancelled only on the live API, a paused one keeps its resume date", async () => {
  vi.stubEnv("PADDLE_API_KEY", "test");
  vi.stubEnv("PADDLE_ENV", "");
  await expect(cancelSubscription("sub")).rejects.toThrow(/PADDLE_ENV/);
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.stubEnv("PADDLE_ENV", "sandbox");
  await expect(cancelSubscription("sub")).rejects.toThrow(/404/);
  vi.stubEnv("PADDLE_ENV", "production");
  await expect(cancelSubscription("sub")).resolves.toBeUndefined();
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_: string, o: RequestInit) => { calls.push(o.method!); return Response.json({ data: { status: "paused", scheduled_change: { action: "resume" } } }); });
  await cancelSubscription("sub");
  expect(calls).toEqual(["GET", "POST"]);
});
it("the daily AI stop works without, or with a mistyped, AI_DAILY_ALERT_USD", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
  for (const [env, want] of [["", 50], ["$20", 50], ["20", 20]] as const) {
    vi.stubEnv("AI_DAILY_ALERT_USD", env);
    expect(realDeps().config.dailySpendAlertUsd).toBe(want);
  }
});
