import { randomUUID } from "node:crypto";
import { FREE, isDisposableEmail, LIMITS } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

/** Shown as is by the desktop app. */
const STILL_MAKING = "Your free video is still being made. Give it a few minutes, then try again.";
export type ReserveResult =
  | { ok: true; videoId: string; isTrial: boolean }
  | { ok: false; status: 402 | 403 | 404 | 409; reason: "no_videos_left" | "blocked" | "no_game" | "revise_first" | typeof STILL_MAKING };

// A failed free video gives its credit back, so without this someone could make us render and plan broken ones forever.
// Counted: tries that reached a recipe, so a PC that failed to film costs nothing. All tries have an end too.
const MAX_FREE_TRIES = FREE.videos + 4;
const MAX_ALL_TRIES = 25;

// Row first, then the atomic rpc. If the rpc refuses, the row is deleted so nothing is left unpaid.
export async function reserveVideo(db: Db, userId: string, gameId: string): Promise<ReserveResult> {
  const { data: game, error: gameErr } = await db.from("games").select("id").eq("id", gameId).eq("user_id", userId).maybeSingle();
  if (gameErr) throw new Error(`games read: ${gameErr.message}`);
  if (!game) return { ok: false, status: 404, reason: "no_game" };

  const { count: freeTries, error: triesErr } = await db.from("credit_ledger").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("bucket", "trial").eq("delta", -1);
  if (triesErr) throw new Error(`trial tries: ${triesErr.message}`);

  const { count: planned, error: plannedErr } = await db.from("videos").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("is_trial", true).not("recipe", "is", null);
  if (plannedErr) throw new Error(`trial tries: ${plannedErr.message}`);

  const videoId = randomUUID();
  const { error: insErr } = await db.from("videos").insert({
    id: videoId,
    user_id: userId,
    game_id: gameId,
    type: "gameplay_highlight",
    status: "reserved",
  });
  if (insErr) throw new Error(`videos insert: ${insErr.message}`);

  const { data: bucket, error } = await db.rpc("reserve_video", { p_user: userId, p_video: videoId, p_allow_trial: (planned ?? 0) < MAX_FREE_TRIES && (freeTries ?? 0) < MAX_ALL_TRIES });
  if (error) {
    await db.from("videos").delete().eq("id", videoId);
    if (error.message.includes("no_credits")) return { ok: false, status: 402, reason: "no_videos_left" };
    if (error.message.includes("blocked")) return { ok: false, status: 403, reason: "blocked" };
    if (error.message.includes("still_making")) return { ok: false, status: 409, reason: STILL_MAKING };
    // The free video that is there gets changed on the website; filming another would use up a change.
    if (error.message.includes("revise_first")) return { ok: false, status: 409, reason: "revise_first" };
    throw new Error(`reserve_video: ${error.message}`);
  }
  if (bucket === "trial") {
    const { error: markErr } = await db.from("videos").update({ is_trial: true }).eq("id", videoId);
    if (markErr) {
      // Unmarked, the free video would count as paid and hand out the clean file.
      await db.rpc("refund_video", { p_video: videoId });
      await db.from("videos").delete().eq("id", videoId);
      throw new Error(`mark trial: ${markErr.message}`);
    }
  }
  return { ok: true, videoId, isTrial: bucket === "trial" };
}

type Watchable = { status: string; is_trial: boolean; master_key: string | null; preview_key: string | null };
/** The one file the owner may watch: a free video only has its watermarked preview, a paid one its master once it passed the checks. */
export function watchKey(v: Watchable): string | null {
  if (!["ready", "awaiting_approval", "approved", "posted"].includes(v.status)) return null;
  // A free video moves past "ready" only once its owner paid: from then on it is the clean file.
  return v.is_trial && v.status === "ready" ? v.preview_key : v.master_key;
}

/** videos.error is for us (file paths, ffmpeg output); the user gets a plain sentence. */
export function plainVideoError(v: { status: string; error: string | null }): string | null {
  if (v.status !== "failed") return null;
  if (v.error === "Daily refund limit reached") return "We couldn't finish this video, and you've reached today's refund limit. Try the refund again tomorrow.";
  return `${v.error?.startsWith("stuck") ? "This video took too long, so we stopped it." : "We couldn't finish this video."} Your video credit is back.`;
}

const REFUNDABLE = ["reserved", "recording", "uploading", "failed"];
// The recipe is enough to render the video at home, so refunds after it are limited. 
export async function refundVideo(db: Db, userId: string, videoId: string): Promise<"refunded" | "not_found" | "not_refundable" | "capped"> {
  const { data: v, error: readErr } = await db.from("videos").select("id").eq("id", videoId).eq("user_id", userId).maybeSingle();
  if (readErr) throw new Error(`refund read: ${readErr.message}`);
  if (!v) return "not_found";
  const { data, error } = await db.rpc("close_video", { p_video: videoId, p_from: REFUNDABLE, p_to: "refunded", p_error: null, p_cap: LIMITS.refundsAfterRecipePerDay });
  if (error) throw new Error(`close_video: ${error.message}`);
  return data === "ok" ? "refunded" : data === "capped" ? "capped" : "not_refundable";
}

// /24 (IPv4) or first 3 groups (IPv6), plus the UTC day: claim_trial allows 3 claims per bucket per 24 h.
export function ipBucket(ip: string, now = Date.now()): string {
  const net = ip.includes(":") ? ip.split(":").slice(0, 3).join(":") : ip.split(".").slice(0, 3).join(".");
  return `${net}|${new Date(now).toISOString().slice(0, 10)}`;
}

/** One person, one claim of free videos: "j.doe+2@googlemail.com" and "jdoe@gmail.com" are the same inbox. */
export function inboxKey(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const name = local.split("+")[0]!;
  return /^(gmail|googlemail)\.com$/.test(domain) ? `${name.replaceAll(".", "")}@gmail.com` : `${name}@${domain}`;
}

// The free videos are granted together at the first real reservation of a user who has nothing to spend. claim_trial is the single
// gate (one per user, email, PC, game, and 3 per IP block per day); on refusal the normal reserve answers 402.
export async function maybeClaimTrial(
  db: Db,
  a: { userId: string; deviceId: string; gameId: string; ip: string; hash: (v: string) => string },
): Promise<boolean> {
  const { data: p } = await db.from("profiles").select("email, trial_used_at").eq("id", a.userId).maybeSingle();
  if (!p || p.trial_used_at) return false;
  // Disposable-email addresses can sign up but never get the free videos (BACKEND 11.3).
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
    p_email_hash: a.hash(inboxKey(p.email)),
    p_install_hash: dev.install_id_hash,
    p_universe: a.hash(String(game.universe_id)),
    p_ip24_day_hash: a.hash(ipBucket(a.ip)),
  });
  if (error) throw new Error(`claim_trial: ${error.message}`);
  return ok === true;
}
