"use server";

import { z } from "zod";
import { isDemo } from "@/lib/env";
import { requireAdmin } from "@/lib/admin/guard";
import { resetKillCache } from "@/lib/server/kill";
import { createAdminSupabase } from "@/lib/supabase/admin";

export type Result = { ok: true; message: string } | { ok: false; message: string };
const uid = z.string().min(1);

async function run(action: string, userId: string, meta: Record<string, unknown>, work: (db: NonNullable<ReturnType<typeof createAdminSupabase>>) => Promise<string | null>): Promise<Result> {
  const admin = await requireAdmin();
  if (isDemo) return { ok: true, message: "Done (demo)" };
  const db = createAdminSupabase();
  if (!db) return { ok: false, message: "Admin client unavailable" };
  const err = await work(db);
  if (err) return { ok: false, message: err };
  await db.from("audit_log").insert({ user_id: userId, action, meta: { ...meta, by: admin.id } });
  return { ok: true, message: "Done" };
}

export async function grantVideos(input: unknown): Promise<Result> {
  const p = z.object({ userId: uid, n: z.coerce.number().int().min(1).max(100), reason: z.string().trim().min(3).max(200) }).safeParse(input);
  if (!p.success) return { ok: false, message: "Enter 1-100 videos and a reason" };
  const { userId, n, reason } = p.data;
  return run("admin.grant", userId, { n, reason }, async (db) => {
    const { error } = await db.rpc("grant_credits", { p_user: userId, p_n: n, p_bucket: "pack", p_ref: `admin:${userId}:${Date.now()}`, p_expires: null });
    return error?.message ?? null;
  });
}

export async function refundLastVideo(input: unknown): Promise<Result> {
  const p = z.object({ userId: uid }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  const { userId } = p.data;
  return run("admin.refund", userId, {}, async (db) => {
    // Only a video that cost a credit: a paid new version has no 'video:<id>' row. shortcut: the last 100 charges, plenty for "the last one".
    const { data: rows } = await db.from("credit_ledger").select("ref").eq("user_id", userId).or("ref.like.video:%,ref.like.refund:%").order("id", { ascending: false }).limit(200);
    const refs = (rows ?? []).map((r) => String(r.ref).split(":"));
    const back = new Set(refs.filter(([k]) => k === "refund").map(([, id]) => id));
    const ids = refs.flatMap(([k, id]) => (k === "video" && !back.has(id) ? [id!] : []));
    const { data } = ids.length
      ? await db.from("videos").select("id").eq("user_id", userId).in("id", ids).neq("status", "refunded").order("created_at", { ascending: false }).limit(1).maybeSingle()
      : { data: null };
    if (!data) return "No video to refund";
    const { data: refunded, error } = await db.rpc("refund_video", { p_video: data.id });
    return error?.message ?? (refunded === false ? "Already refunded" : null);
  });
}

export async function setBlocked(input: unknown): Promise<Result> {
  const p = z.object({ userId: uid, blocked: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  const { userId, blocked } = p.data;
  return run(blocked ? "admin.block" : "admin.unblock", userId, {}, async (db) => {
    const { error } = await db.from("profiles").update(blocked ? { blocked_at: new Date().toISOString() } : { blocked_at: null, upload_strikes: 0 }).eq("id", userId);
    return error?.message ?? null;
  });
}

export async function retryPost(input: unknown): Promise<Result> {
  const p = z.object({ postId: uid }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  const { postId } = p.data;
  const admin = await requireAdmin();
  if (isDemo) return { ok: true, message: "Retried (demo)" };
  const db = createAdminSupabase();
  if (!db) return { ok: false, message: "Admin client unavailable" };
  const { data: post } = await db.from("posts").select("user_id,status").eq("id", postId).maybeSingle();
  if (!post) return { ok: false, message: "Post not found" };
  if (post.status === "needs_reconnect") return { ok: false, message: "The user must reconnect the account first" };
  if (post.status !== "failed") return { ok: false, message: "Post is not failed" };
  // The dispatcher job picks up scheduled posts whose slot has passed.
  const { error } = await db.from("posts").update({ status: "scheduled", slot_at: new Date().toISOString(), last_error: null }).eq("id", postId).eq("status", "failed");
  if (error) return { ok: false, message: error.message };
  await db.from("audit_log").insert({ user_id: post.user_id, action: "admin.retry_post", meta: { postId, by: admin.id } });
  return { ok: true, message: "Retry queued" };
}

// One source: the app_settings row (read by routes via killSwitch(), by jobs, and by spend-watch). Applies within 15 s.
export async function setKillSwitch(input: unknown): Promise<Result> {
  const p = z.object({ state: z.enum(["off", "batches", "signups", "all"]) }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  const admin = await requireAdmin();
  if (isDemo) return { ok: true, message: "Done (demo)" };
  const db = createAdminSupabase();
  if (!db) return { ok: false, message: "Admin client unavailable" };
  const value = p.data.state === "off" ? "none" : p.data.state;
  const { error } = await db.from("app_settings").upsert({ key: "kill_switch", value, reason: `admin ${admin.id}`, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await db.from("audit_log").insert({ user_id: admin.id, action: "admin.kill_switch", meta: { state: p.data.state } });
  resetKillCache();
  return { ok: true, message: "Saved. Active within seconds" };
}
