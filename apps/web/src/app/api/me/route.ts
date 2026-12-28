import { postsPerDay } from "@bloxreel/shared";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, unavailable } from "@/lib/server/guard";
import { currentPlan, freeVideosLeft } from "@/lib/server/plan";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Shape is a contract with the desktop app (docs/desktop-api.md): do not change without telling it.
export const POST = desktopRoute({
  schema: z.object({}).passthrough().optional(),
  limit: "api",
  device: true,
  handler: async ({ dev }) => {
    if (isDemo) return Response.json({ email: "demo@bloxreel.test", plan: "cheap", credits: 3, freeVideos: 0, games: [{ id: "00000000-0000-4000-8000-000000000001", name: "Pet Hatch", placeId: 1, universeId: 1, perDay: 2, times: ["12:00", "18:00"] }] });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const userId = dev!.userId;
    const [p, plan, bal, games, posting] = await Promise.all([
      db.from("profiles").select("email, trial_used_at").eq("id", userId).maybeSingle(),
      currentPlan(db, userId),
      db.rpc("credit_balance", { p_user: userId }),
      db.from("games").select("id, name, place_id, universe_id").eq("user_id", userId).order("created_at"),
      db.from("game_post_settings").select("game_id, per_day, times").eq("user_id", userId),
    ]);
    const bad = [p, bal, games, posting].find((r) => r.error);
    if (bad) throw new Error(`me: ${bad.error!.message}`); // a 500 is retried; "0 credits, no plan" would be believed
    // same defaults as lib/data/server.ts when a game has no settings row yet
    const set = new Map((posting.data ?? []).map((s) => [s.game_id, s]));
    const buckets = (bal.data ?? []) as { bucket: string; remaining: number }[];
    const email = p.data?.email ?? "";
    const trialUsedAt = p.data?.trial_used_at ?? null;
    const freeVideos = freeVideosLeft({ plan, email, trialUsedAt, buckets });
    return Response.json({
      email,
      plan,
      // Before the first filming the free videos are not in the balance yet.
      credits: buckets.reduce((n, r) => n + Math.max(0, r.remaining), 0) + (trialUsedAt ? 0 : freeVideos),
      freeVideos,
      games: (games.data ?? []).map((g) => ({ id: g.id, name: g.name, placeId: g.place_id === null ? null : Number(g.place_id), universeId: Number(g.universe_id), perDay: Math.min(set.get(g.id)?.per_day ?? 1, postsPerDay(plan)), times: set.get(g.id)?.times ?? ["18:00"] })),
    });
  },
});
