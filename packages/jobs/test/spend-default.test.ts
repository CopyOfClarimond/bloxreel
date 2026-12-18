import { afterEach, expect, it, vi } from "vitest";
import { realDeps } from "../src/deps.real";

afterEach(() => vi.unstubAllEnvs());
it("the daily AI stop works without, or with a mistyped, AI_DAILY_ALERT_USD", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
  for (const [env, want] of [["", 50], ["$20", 50], ["20", 20]] as const) {
    vi.stubEnv("AI_DAILY_ALERT_USD", env);
    expect(realDeps().config.dailySpendAlertUsd).toBe(want);
  }
});
