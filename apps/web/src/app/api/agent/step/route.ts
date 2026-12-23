import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { LIMITS } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { runBrain } from "@/lib/server/hooks";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

// What the Director reports each step. Everything inside comes from the user's game: the brain wraps it as data, never instructions.
const Str = z.string().max(80);
export const DirectorState = z.object({
  position: z.tuple([z.number(), z.number(), z.number()]).optional().catch(undefined),
  nearby: z.array(z.object({ name: Str, kind: Str, distance: z.number() })).max(40),
  buttons: z.array(z.string().max(60)).max(8).default([]),
  stats: z.array(z.object({ n: z.string().max(40), v: z.union([z.string().max(40), z.number(), z.boolean()]).transform(String) })).max(12).default([]),
  lastActions: z.array(Str).max(10),
  moments: z.number().int().min(0).max(1000),
  elapsedS: z.number().min(0).max(3600),
});

// The client sends only the video id, the Director state and the plan it got back earlier. Prompts and model are fixed server-side.
// { result: null } means "play by yourself": the desktop's autopilot takes over. Never answer with a wait instead: that froze the character.
export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE), plan: z.string().max(300).optional(), state: DirectorState }),
  limit: "agentStep",
  device: true,
  maxBytes: LIMITS.toolResultMaxBytes,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    const autopilot = () => Response.json({ result: null });
    if (isDemo) return autopilot();

    const db = createAdminSupabase();
    if (!db) return unavailable();
    const { data: v } = await db.from("videos").select("id, status").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (!["reserved", "recording"].includes(v.status)) return fail(409, "Video is not recording");

    // Steps per video, counted in audit_log so that calls the brain failed count too. runBrain checks the dollar caps.
    // Written before it is counted: calls sent at the same moment then see each other.
    const { error: logErr } = await db.from("audit_log").insert({ user_id: userId, action: "agent_step", meta: { videoId: v.id } });
    const { count, error: countErr } = await db.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "agent_step").eq("meta->>videoId", v.id);
    if (logErr || countErr || (count ?? 0) > LIMITS.agentMaxStepsPerVideo) return autopilot(); // no count, no paid call

    const step = await runBrain("director", { plan: body.plan, state: body.state }, userId, v.id).catch((e) => {
      Sentry.captureException(e);
      return null;
    });
    return step ? Response.json({ result: step.action, plan: step.plan }) : autopilot();
  },
});
