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
  position: z.unknown().optional(),
  nearby: z.array(z.object({ name: Str, kind: Str, distance: z.number() })).max(40),
  lastActions: z.array(Str).max(10),
  moments: z.number().int().min(0).max(1000),
  elapsedS: z.number().min(0).max(3600),
});

const ALL = ["walk_to", "interact", "jump", "camera", "wait", "stop"] as const;
const WAIT = { kind: "wait", seconds: 1 } as const;

// The client sends only the video id and the Director state. Prompts, model, goal and allowed actions are fixed server-side.
// `state` is the state object; for older clients the state may instead be the last entry of `toolResults`.
export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE), state: DirectorState.optional(), toolResults: z.array(z.unknown()).max(20).optional() }),
  limit: "agentStep",
  device: true,
  maxBytes: LIMITS.toolResultMaxBytes,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    const st = DirectorState.safeParse(body.state ?? body.toolResults?.at(-1));
    if (!st.success) return fail(400, "Invalid request", { fields: st.error.flatten() });
    const input = { goal: "Record an exciting 8 second highlight of this game.", state: st.data, allowed: [...ALL] };
    // Real brain output is a DirectorAction; the demo brain has another shape, so anything without a `kind` becomes a harmless wait.
    const act = async () => {
      const r = (await runBrain("director", input, userId, { videoId: body.videoId })) as { kind?: unknown } | null;
      return { result: typeof r?.kind === "string" ? r : WAIT };
    };
    if (isDemo) return Response.json(await act());

    const db = createAdminSupabase();
    if (!db) return unavailable();
    const { data: v } = await db.from("videos").select("id, status").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (!["reserved", "recording"].includes(v.status)) return fail(409, "Video is not recording");

    // Per-video caps: steps (audit_log, also counts calls the brain failed) and dollars (ai_usage rows carry the video id).
    const { count } = await db.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "agent_step").eq("meta->>videoId", v.id);
    if ((count ?? 0) >= LIMITS.agentMaxStepsPerVideo) return fail(429, "This video used its AI budget");
    const { data: usage } = await db.from("ai_usage").select("cost_usd").eq("video_id", v.id).limit(1000);
    if ((usage ?? []).reduce((n, r) => n + Number(r.cost_usd), 0) >= LIMITS.agentMaxUsdPerVideo) return fail(429, "This video used its AI budget");
    await db.from("audit_log").insert({ user_id: userId, action: "agent_step", meta: { videoId: v.id } });

    return Response.json(await act());
  },
});
