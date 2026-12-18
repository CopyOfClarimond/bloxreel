// Real dependencies of the AI intro job.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Deps } from "./deps";
import { aiLeft, editorAssets, supabaseAdmin } from "./deps.real";
import { higgsfieldFromEnv } from "./higgsfield";
import type { IntroDeps } from "./logic/intro";
import { grabFrame, joinIntro, makeTitle } from "./stitch";

const ok = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

export function makeIntroJobs(s: SupabaseClient): IntroDeps["jobs"] {
  return {
    claim: async (videoId, quotas) => ok(await s.rpc("claim_ai_intro", { p_video: videoId, p_quotas: quotas }), "claim_ai_intro") as string | null,
    start: async (jobId) =>
      !!ok(await s.from("ai_jobs").update({ started_at: new Date().toISOString() }).eq("id", jobId).eq("status", "pending").is("started_at", null).select("id"), "start intro")?.length,
    async setRequest(jobId, requestId, costUsd) {
      ok(await s.from("ai_jobs").update({ external_id: requestId, cost_usd: costUsd }).eq("id", jobId), "save intro request");
    },
    async fail(jobId, status, reason) {
      ok(await s.from("ai_jobs").update({ status, error: reason }).eq("id", jobId).eq("status", "pending"), "fail intro");
    },
    finish: async (jobId, r) =>
      ok(await s.rpc("finish_ai_intro", { p_job: jobId, p_master: r.masterKey, p_intro: r.introKey, p_bytes: r.bytes, p_duration: r.durationS }), "finish_ai_intro") as string | null,
    clips: async (videoId) =>
      (ok(await s.from("moments").select("id, clip_key, heuristic_score").eq("video_id", videoId), "intro clips") ?? [])
        .map((m) => ({ clipId: m.id as string, key: m.clip_key as string, score: Number(m.heuristic_score ?? 0) })),
    aiLeft: (userId) => aiLeft(s, userId),
    async recordSpend(u) {
      ok(await s.from("ai_usage").insert({ user_id: u.userId, video_id: u.videoId, provider: "higgsfield", model: u.model, seconds: u.seconds, cost_usd: u.costUsd }), "record intro spend");
    },
  };
}

export const introDeps = (d: Deps, sleep: IntroDeps["sleep"]): IntroDeps => ({
  d, sleep,
  hf: higgsfieldFromEnv(),
  jobs: makeIntroJobs(supabaseAdmin()),
  media: {
    grabFrame,
    joinIntro: ({ trackId, ...a }) => {
      const { sfxDir, musicPath } = editorAssets(trackId);
      return joinIntro({ ...a, sfxDir, musicPath });
    },
    makeTitle: (a) => makeTitle({ ...a, fontPath: editorAssets("").fontPath }),
  },
});
