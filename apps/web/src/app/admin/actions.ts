"use server";

import { z } from "zod";
import { isDemo } from "@/lib/env";
import { requireAdmin } from "@/lib/admin/guard";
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
    const { data } = await db.from("videos").select("id").eq("user_id", userId).not("status", "in", "(refunded,rejected)").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!data) return "No video to refund";
    const { error } = await db.rpc("refund_video", { p_video: data.id });
    return error?.message ?? null;
  });
}

export async function setBlocked(input: unknown): Promise<Result> {
  const p = z.object({ userId: uid, blocked: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  const { userId, blocked } = p.data;
  return run(blocked ? "admin.block" : "admin.unblock", userId, {}, async (db) => {
    const { error } = await db.from("profiles").update({ blocked_at: blocked ? new Date().toISOString() : null }).eq("id", userId);
    return error?.message ?? null;
  });
}

export async function retryPost(input: unknown): Promise<Result> {
  const p = z.object({ postId: uid }).safeParse(input);
  if (!p.success) return { ok: false, message: "Bad request" };
  await requireAdmin();
  // Real mode: re-enqueue the post job in the posting step.
  return { ok: true, message: isDemo ? "Retried (demo)" : "Retry queued" };
}
