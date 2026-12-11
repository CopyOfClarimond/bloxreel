import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, unavailable } from "@/lib/server/guard";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Shape is a contract with the desktop app (docs/desktop-api.md): do not change without telling it.
export const POST = desktopRoute({
  schema: z.object({}).passthrough().optional(),
  limit: "api",
  device: true,
  handler: async ({ dev }) => {
    if (isDemo) return Response.json({ email: "demo@bloxreel.test", plan: "cheap", credits: 3, games: [] });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const userId = dev!.userId;
    const [p, sub, bal, games] = await Promise.all([
      db.from("profiles").select("email").eq("id", userId).maybeSingle(),
      db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due"]).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      db.rpc("credit_balance", { p_user: userId }),
      db.from("games").select("id, name, place_id, universe_id").eq("user_id", userId).order("created_at"),
    ]);
    return Response.json({
      email: p.data?.email ?? "",
      plan: sub.data?.plan === "cheap" || sub.data?.plan === "pro" ? sub.data.plan : null,
      credits: ((bal.data ?? []) as { remaining: number }[]).reduce((n, r) => n + Math.max(0, r.remaining), 0),
      games: (games.data ?? []).map((g) => ({ id: g.id, name: g.name, placeId: g.place_id === null ? null : Number(g.place_id), universeId: Number(g.universe_id) })),
    });
  },
});
