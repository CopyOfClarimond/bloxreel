import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { LIMITS } from "@bloxreel/shared";
import { features, serverEnv } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";

type Rule = { max: number; windowS: number; failClosed?: boolean };

// BACKEND.md §11.1. Code send and batch start fail closed (cost / abuse).
const RULES = {
  codeSend: { max: 5, windowS: 3600, failClosed: true }, // per email
  batchStart: { max: 100, windowS: 86400, failClosed: true }, // per user; a video takes 2 calls (reserve + recipe), so 40 a day plus retries. Credits cap the cost.
  gameScan: { max: 80, windowS: 86400, failClosed: true }, // per user; planning, one look per story, repairs; every call needs a reserved video
  uploadUrl: { max: 600, windowS: 3600 }, // a video is ~11 files with 2 calls each; uploadMb is the real guard
  uploadMb: { max: 10_000, windowS: 86400, failClosed: true }, // megabytes a user may start uploading; two weekly batches are ~5,000
  deviceStart: { max: 30, windowS: 3600 }, // per IP; each one writes a row without any sign-in
  agentStep: { max: 600, windowS: 3600 },
  socialConnect: { max: 10, windowS: 3600 },
  downloadLink: { max: 3, windowS: 86400 },
  billing: { max: 10, windowS: 3600 },
  planChange: { max: 1, windowS: 30, failClosed: true }, // per user; a lock, so two clicks cannot both reach Paddle
  api: { max: 300, windowS: 60 }, // per IP
  wishDay: { max: LIMITS.wishesPerDay, windowS: 86400, failClosed: true }, // per user; each text read costs an AI call
  wishMinute: { max: 3, windowS: 60 },
} satisfies Record<string, Rule>;

export type LimitName = keyof typeof RULES;
/** down: refused because no store could count, not because of the caller. */
export type LimitResult = { ok: boolean; retryAfterS: number; down?: boolean };

// In-memory, one server instance only: enough for the per-minute rule, and for demo mode.
const hits = new Map<string, number[]>();

function memoryLimit(id: string, { max, windowS }: Rule, n: number): LimitResult {
  if (hits.size > 10_000) hits.clear(); // bound memory
  const now = Date.now();
  const recent = (hits.get(id) ?? []).filter((t) => now - t < windowS * 1000);
  if (recent.length + n > max) {
    hits.set(id, recent);
    return { ok: false, retryAfterS: Math.max(1, Math.ceil(((recent[0] ?? now) + windowS * 1000 - now) / 1000)) };
  }
  for (let i = 0; i < n; i++) recent.push(now);
  hits.set(id, recent);
  return { ok: true, retryAfterS: 0 };
}

/** One home or server owns a whole IPv6 /64, so counting single addresses would count nobody. Other keys stay as they are. */
export function limitKey(key: string): string {
  if (!key.includes(":") || key.includes(".")) return key;
  const [head = [], tail] = key.split("::").map((x) => x.split(":").filter(Boolean));
  const zeros = tail ? Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  return [...head, ...zeros, ...(tail ?? [])].slice(0, 4).join(":");
}

const upstash = new Map<LimitName, Ratelimit>();

function upstashFor(name: LimitName) {
  let rl = upstash.get(name);
  if (!rl) {
    const env = serverEnv();
    rl = new Ratelimit({
      redis: new Redis({ url: env.UPSTASH_REDIS_REST_URL!, token: env.UPSTASH_REDIS_REST_TOKEN! }),
      limiter: Ratelimit.slidingWindow(RULES[name].max, `${RULES[name].windowS} s`),
      prefix: `rl:${name}`,
    });
    upstash.set(name, rl);
  }
  return rl;
}

/** Counts `n` against the key. Upstash first; when it is missing or down the database counts the hourly and daily rules instead. */
export async function limit(name: LimitName, rawKey: string, n = 1): Promise<LimitResult> {
  const key = limitKey(rawKey);
  const rule: Rule = RULES[name];
  if (features.upstash) {
    try {
      const r = await upstashFor(name).limit(key, { rate: n });
      // Upstash lets a slow call through; that is not a count, so use the fallback.
      if (r.reason === "timeout") throw new Error("timeout");
      return { ok: r.success, retryAfterS: r.success ? 0 : Math.max(1, Math.ceil((r.reset - Date.now()) / 1000)) };
    } catch {
      // down: use the fallback below
    }
  }
  const db = rule.windowS >= 3600 || rule.failClosed ? createAdminSupabase() : null;
  if (db) {
    const { data, error } = await db.rpc("rate_hit", { p_key: `${name}:${key}`, p_n: n, p_max: rule.max, p_window_s: rule.windowS });
    if (!error) return { ok: data === 0, retryAfterS: Number(data) };
    if (rule.failClosed) return { ok: false, retryAfterS: 60, down: true };
  }
  return memoryLimit(`${name}:${key}`, rule, n);
}
