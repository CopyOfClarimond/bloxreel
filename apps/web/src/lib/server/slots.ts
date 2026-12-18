import { assignSlots } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

/** The game's next free posting slots, from what is in the database now (a browser tab can be hours old). */
export async function freeSlots(db: Db, gameId: string, count: number, now = Date.now()): Promise<number[]> {
  const [set, posts] = await Promise.all([
    db.from("game_post_settings").select("times, per_day, timezone").eq("game_id", gameId).maybeSingle(),
    db.from("posts").select("slot_at, videos!inner(game_id)").eq("videos.game_id", gameId).not("status", "in", "(draft,cancelled)").gte("slot_at", new Date(now - 2 * 86_400_000).toISOString()),
  ]);
  if (set.error || posts.error) throw new Error(`freeSlots: ${(set.error ?? posts.error)!.message}`);
  const s = set.data;
  return assignSlots(
    (posts.data ?? []).map((p) => Date.parse(p.slot_at as string)),
    count,
    { times: s?.times ?? ["18:00"], perDay: s?.per_day ?? 1, timezone: s?.timezone ?? "UTC" },
    now,
  );
}
