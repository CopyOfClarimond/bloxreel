import { randomUUID } from "node:crypto";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export type ReserveResult =
  | { ok: true; videoId: string }
  | { ok: false; status: 402 | 403 | 404; reason: "no_videos_left" | "blocked" | "no_game" };

// Row first, then the atomic rpc. If the rpc refuses, the row is deleted so nothing is left unpaid.
export async function reserveVideo(db: Db, userId: string, gameId: string, kind: "real" | "ai"): Promise<ReserveResult> {
  const { data: game } = await db.from("games").select("id").eq("id", gameId).eq("user_id", userId).maybeSingle();
  if (!game) return { ok: false, status: 404, reason: "no_game" };

  const videoId = randomUUID();
  const { error: insErr } = await db.from("videos").insert({
    id: videoId,
    user_id: userId,
    game_id: gameId,
    type: kind === "ai" ? "ai_hook" : "gameplay_highlight",
    has_ai: kind === "ai",
    status: "reserved",
  });
  if (insErr) throw new Error(`videos insert: ${insErr.message}`);

  // Trial credit only covers real gameplay, never AI clips.
  const { data: bucket, error } = await db.rpc("reserve_video", { p_user: userId, p_video: videoId, p_allow_trial: kind === "real" });
  if (error) {
    await db.from("videos").delete().eq("id", videoId);
    if (error.message.includes("no_credits")) return { ok: false, status: 402, reason: "no_videos_left" };
    if (error.message.includes("blocked")) return { ok: false, status: 403, reason: "blocked" };
    throw new Error(`reserve_video: ${error.message}`);
  }
  if (bucket === "trial") await db.from("videos").update({ is_trial: true }).eq("id", videoId);
  return { ok: true, videoId };
}

const REFUNDABLE = ["reserved", "recording", "uploading", "failed"];

export async function refundVideo(db: Db, userId: string, videoId: string): Promise<"refunded" | "not_found" | "not_refundable"> {
  const { data: v } = await db.from("videos").select("id, status").eq("id", videoId).eq("user_id", userId).maybeSingle();
  if (!v) return "not_found";
  if (!REFUNDABLE.includes(v.status)) return "not_refundable";
  const { error } = await db.rpc("refund_video", { p_video: videoId });
  if (error) throw new Error(`refund_video: ${error.message}`);
  await db.from("videos").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", videoId);
  return "refunded";
}
