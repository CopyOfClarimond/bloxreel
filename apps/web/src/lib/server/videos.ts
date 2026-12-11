import { randomUUID } from "node:crypto";
import { isDisposableEmail } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export type ReserveResult =
  | { ok: true; videoId: string; isTrial: boolean }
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
  return { ok: true, videoId, isTrial: bucket === "trial" };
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

// /24 (IPv4) or first 3 groups (IPv6), plus the UTC day: claim_trial caps 3 free videos per bucket per 24 h.
export function ipBucket(ip: string, now = Date.now()): string {
  const net = ip.includes(":") ? ip.split(":").slice(0, 3).join(":") : ip.split(".").slice(0, 3).join(".");
  return `${net}|${new Date(now).toISOString().slice(0, 10)}`;
}

// The free video is granted at the first real reservation of a user who has nothing to spend. claim_trial is the single
// gate (one per user, email, PC, game, and 3 per IP block per day); on refusal the normal reserve answers 402.
export async function maybeClaimTrial(
  db: Db,
  a: { userId: string; deviceId: string; gameId: string; ip: string; hash: (v: string) => string },
): Promise<boolean> {
  const { data: p } = await db.from("profiles").select("email, trial_used_at").eq("id", a.userId).maybeSingle();
  if (!p || p.trial_used_at) return false;
  // Disposable-email addresses can sign up but never get the free video (BACKEND 11.3).
  if (isDisposableEmail(p.email)) return false;
  const { data: bal } = await db.rpc("credit_balance", { p_user: a.userId });
  if (((bal ?? []) as { remaining: number }[]).some((r) => r.remaining > 0)) return false;
  const [{ data: dev }, { data: game }] = await Promise.all([
    db.from("devices").select("install_id_hash").eq("id", a.deviceId).maybeSingle(),
    db.from("games").select("universe_id").eq("id", a.gameId).eq("user_id", a.userId).maybeSingle(),
  ]);
  if (!dev || !game) return false;
  const { data: ok, error } = await db.rpc("claim_trial", {
    p_user: a.userId,
    p_email_hash: a.hash(p.email.trim().toLowerCase()),
    p_install_hash: dev.install_id_hash,
    p_universe: a.hash(String(game.universe_id)),
    p_ip24_day_hash: a.hash(ipBucket(a.ip)),
  });
  if (error) throw new Error(`claim_trial: ${error.message}`);
  return ok === true;
}
