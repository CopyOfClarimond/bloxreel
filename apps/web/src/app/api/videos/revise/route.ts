import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { z } from "zod";
import { AI_CAPS_USD, cleanWish, isChip, isPlanId, isWish, PLAN_IDS, PLANS, scriptOf, WISH_MAX, type Recipe } from "@bloxreel/shared";
import { route } from "@/lib/api";
import { isDemo } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { holdBudget, releaseBudget } from "@/lib/server/budget";
import { fail, unavailable } from "@/lib/server/guard";
import { runReadWish } from "@/lib/server/hooks";
import { killSwitch } from "@/lib/server/kill";
import { makeVersion } from "@/lib/server/revise";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** The new version is planned after the answer has gone out (up to four AI calls and the voice). */
export const maxDuration = 300;

const ASK = "Tell us what to change in the video, like the captions, the sound or the idea.";
// What start_revision raises, in the user's words; the checks before the AI call say the same.
const REFUSED = {
  not_found: [404, "Video not found."],
  not_ready: [409, "This video can't be changed right now."],
  clips_gone: [409, "The clips of this video are gone, so it can't be changed. Film a new one in the app."],
  already_revised: [409, "A new version of this video is already there."],
  no_revisions: [402, "You have used every change for this video. A bigger plan has more."],
  no_credits: [402, "You have no free videos left. A plan makes more."],
  blocked: [403, "This account is blocked. Contact support."],
} as const;
const refuse = (k: keyof typeof REFUSED) => fail(REFUSED[k][0], REFUSED[k][1]);
const DEAD = ["failed", "refunded"];
/** What one new version can cost in AI at most, and what each video still to be made must keep, in USD. */
const VERSION_USD = 0.25, VIDEO_USD = 0.3;

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;
type Balance = { bucket: string; remaining: number }[];

async function rpc<T>(db: Db, name: string, args: object): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

/**
 * Changes share the plan's monthly AI budget with the videos still to be made. The money is booked first, then checked, so changes
 * asked at the same time cannot all take the same dollars. A sentence = no room for this change.
 */
async function bookVersion(db: Db, userId: string): Promise<{ holdId: number } | { no: string }> {
  const hold = await holdBudget(db, "version", userId, null);
  const [left, balance] = await Promise.all([
    rpc<number | string>(db, "ai_left", { p_user: userId, p_caps: AI_CAPS_USD }),
    rpc<Balance>(db, "credit_balance", { p_user: userId }),
  ]);
  const videos = (balance ?? []).find((b) => b.bucket === "plan")?.remaining ?? 0;
  // `left` is what remains after the booking.
  if (hold && Number(hold.left_usd) >= VERSION_USD - 1e-9 && Number(left) >= VIDEO_USD * videos - 1e-9) return { holdId: hold.hold_id };
  if (hold) await releaseBudget(db, hold.hold_id);
  const [now] = (await rpc<{ month_start: string }[] | null>(db, "plan_now", { p_user: userId })) ?? [];
  const from = new Date(now?.month_start ?? Date.now());
  // The last day of a shorter month, as the database counts months.
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  next.setUTCDate(Math.min(from.getUTCDate(), new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
  return { no: `You have used this month's changes. We keep the rest for your new videos. Changes are back on ${next.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}.` };
}

export const POST = route({
  schema: z.object({ videoId: z.string().regex(UUID_RE), wish: z.string().max(2000) }),
  auth: "user",
  limit: "api",
  handler: async ({ body, userId }) => {
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    const wish = cleanWish(body.wish, 2000);
    if (!isWish(wish) || wish.length > WISH_MAX) return fail(422, ASK);
    if (isDemo) return Response.json({ videoId: randomUUID() }, { status: 202 });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    if (!process.env.ANTHROPIC_API_KEY) return fail(503, "Changes can't be made right now. Nothing was used up, so try again later.");

    // Everything that can be refused for free is refused before the AI call.
    const [{ data: profile }, { data: parent }, { data: children }, { count: clips }] = await Promise.all([
      db.from("profiles").select("blocked_at, deleted_at").eq("id", userId!).maybeSingle(),
      db.from("videos").select("id, status, is_trial, recipe, game_id, parent_id").eq("id", body.videoId).eq("user_id", userId!).maybeSingle(),
      db.from("videos").select("id, status").eq("parent_id", body.videoId).eq("user_id", userId!),
      db.from("moments").select("id", { count: "exact", head: true }).eq("video_id", body.videoId).eq("user_id", userId!),
    ]);
    if (!profile || profile.blocked_at || profile.deleted_at) return refuse("blocked");
    if (!parent) return refuse("not_found");
    if ((children ?? []).some((c) => !DEAD.includes(c.status))) return refuse("already_revised");
    if (!parent.recipe || !(parent.status === "ready" || (!parent.is_trial && parent.status === "awaiting_approval"))) return refuse("not_ready");
    if (!clips) return refuse("clips_gone");
    if (parent.is_trial) {
      const bal = await rpc<Balance>(db, "credit_balance", { p_user: userId });
      if (!(bal ?? []).some((b) => b.bucket === "trial" && b.remaining > 0)) return refuse("no_credits");
    } else {
      const { data: sub, error } = await db.from("subscriptions").select("plan, status").eq("user_id", userId!)
        .in("status", ["active", "past_due", "paused"]).order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`subscriptions read: ${error.message}`);
      if (sub?.status === "paused") return fail(409, "Your plan is paused. Start it again to change videos.");
      const plan = isPlanId(sub?.plan) ? sub.plan : null;
      if (!plan) return fail(402, "Changing videos needs a running plan.");
      let versions = 1;
      for (let up = parent.parent_id as string | null, i = 0; up && i < 20; i++) {
        const { data: p } = await db.from("videos").select("parent_id, status").eq("id", up).eq("user_id", userId!).maybeSingle();
        if (p && !DEAD.includes(p.status)) versions++;
        up = p?.parent_id ?? null;
      }
      if (versions > PLANS[plan].revisions) return refuse("no_revisions");
    }
    const { data: last } = await db.from("taste_notes").select("text").eq("user_id", userId!)// A version that failed leaves no note behind: the same words may be sent again.
      .in("video_id", [parent.id, ...(children ?? []).filter((c) => !DEAD.includes(c.status)).map((c) => c.id)])
      .is("retired_at", null).order("created_at", { ascending: false }).limit(1);
    if (last?.[0]?.text === wish && !isChip(wish)) return fail(422, "You already told us that. Say what else to change.");
    if (!(await limit("wishMinute", userId!)).ok) return fail(429, "Wait a minute, then try again.");
    if (!(await limit("wishDay", userId!)).ok) return fail(429, "That is all the changes we can read today. Try again tomorrow.");

    let holdId: number | undefined, handedOn = false;
    if (!parent.is_trial) {
      const booked = await bookVersion(db, userId!);
      if ("no" in booked) return fail(402, booked.no);
      holdId = booked.holdId;
    }
    try {
      let read;
      try {
        read = await runReadWish({ wish, script: scriptOf(parent.recipe as Recipe) }, userId!, null);
      } catch (e) {
        Sentry.captureException(e);
      }
      if (!read) return fail(503, "We couldn't read that right now. Nothing was used up, so try again later.");
      if (!read.ok) return fail(422, ASK);
      const prefs = { tweaks: read.tweaks, wishes: read.wishes };

      const { data, error } = await db.rpc("start_revision", {
        p_user: userId, p_parent: parent.id, p_text: wish, p_prefs: prefs,
        p_revisions: Object.fromEntries(PLAN_IDS.map((id) => [id, PLANS[id].revisions])),
      });
      if (error) {
        const k = (Object.keys(REFUSED) as (keyof typeof REFUSED)[]).find((x) => error.message.includes(x));
        if (k) return refuse(k);
        if (error.message.includes("videos_one_next")) return refuse("already_revised");
        throw new Error(`start_revision: ${error.message}`);
      }
      const row = (data as { video_id: string; moment_map: Record<string, string> | null }[])[0]!;
      after(() => makeVersion(db, { userId: userId!, parentId: parent.id, childId: row.video_id, gameId: parent.game_id, recipe: parent.recipe as Recipe, wish: prefs, map: row.moment_map ?? {}, holdId }));
      handedOn = true;
      return Response.json({ videoId: row.video_id }, { status: 202 });
    } finally {
      if (holdId !== undefined && !handedOn) await releaseBudget(db, holdId);
    }
  },
});
