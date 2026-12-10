import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { features, serverEnv } from "@/lib/env";

type Rule = { max: number; windowS: number; failClosed?: boolean };

// BACKEND.md §11.1. Code send and batch start fail closed (cost / abuse); the rest fail open.
const RULES = {
  codeSend: { max: 5, windowS: 3600, failClosed: true }, // per email
  batchStart: { max: 10, windowS: 86400, failClosed: true }, // per user
  uploadUrl: { max: 60, windowS: 3600 },
  agentStep: { max: 600, windowS: 3600 },
  socialConnect: { max: 10, windowS: 3600 },
  downloadLink: { max: 3, windowS: 86400 },
  billing: { max: 10, windowS: 3600 },
  api: { max: 300, windowS: 60 }, // per IP
} satisfies Record<string, Rule>;

export type LimitName = keyof typeof RULES;
export type LimitResult = { ok: boolean; retryAfterS: number };

// shortcut: in-memory, single instance only; Upstash replaces it in production
const hits = new Map<string, number[]>();

function memoryLimit(id: string, { max, windowS }: Rule): LimitResult {
  const now = Date.now();
  const recent = (hits.get(id) ?? []).filter((t) => now - t < windowS * 1000);
  if (recent.length >= max) {
    hits.set(id, recent);
    return { ok: false, retryAfterS: Math.max(1, Math.ceil((recent[0] + windowS * 1000 - now) / 1000)) };
  }
  recent.push(now);
  hits.set(id, recent);
  return { ok: true, retryAfterS: 0 };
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

export async function limit(name: LimitName, key: string): Promise<LimitResult> {
  const rule: Rule = RULES[name];
  if (!features.upstash) return memoryLimit(`${name}:${key}`, rule);
  try {
    const r = await upstashFor(name).limit(key);
    return { ok: r.success, retryAfterS: r.success ? 0 : Math.max(1, Math.ceil((r.reset - Date.now()) / 1000)) };
  } catch {
    return rule.failClosed ? { ok: false, retryAfterS: 60 } : { ok: true, retryAfterS: 0 };
  }
}
