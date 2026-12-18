import { expect, it, vi } from "vitest";

const paddle = vi.hoisted(() => vi.fn(() => null));
vi.mock("@/lib/env", () => ({ isDemo: false }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true }) }));
vi.mock("@/lib/server/paddle", () => ({ paddleClient: paddle, priceFor: () => "pri" }));
const blocked = vi.hoisted(() => vi.fn(() => true));
vi.mock("@/lib/server/pro", () => ({ PRO_REFUSED: "refused", planBlocked: (p: string) => p !== "cheap" && blocked() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => null }));
import { changePlan } from "./actions";

it("refuses Pro while its AI intros can't be made, Starter goes on to Paddle", async () => {
  expect(await changePlan({ plan: "pro" })).toEqual({ ok: false, error: "refused" });
  expect(paddle).not.toHaveBeenCalled();
  await changePlan({ plan: "cheap" });
  expect(paddle).toHaveBeenCalledTimes(1);
  blocked.mockReturnValue(false);
  await changePlan({ plan: "pro" });
  expect(paddle).toHaveBeenCalledTimes(2);
});
