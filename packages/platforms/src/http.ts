import type { Platform } from "./types";

/** "zernio" for calls that belong to no single platform (profiles, connect, accounts). */
export type Source = Platform | "zernio";

export type ErrorKind = "auth" | "rate_limit" | "quota" | "invalid" | "transient" | "unknown";

export class PlatformError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly platform: Source,
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(`${platform}: ${message}`);
    this.name = "PlatformError";
  }
}

export interface HttpOpts {
  platform: Source;
  timeoutMs?: number;
  retries?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Extra non-2xx statuses to hand back as success (e.g. 308 for resumable uploads). */
  accept?: number[];
  /** Strings (tokens, secrets) scrubbed from error messages. */
  secrets?: (string | undefined)[];
}

export function redact(text: string, secrets: (string | undefined)[] = []): string {
  let out = text
    .replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']*/g, "$1?[redacted]")
    .replace(/Bearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]")
    .replace(/(access_token|refresh_token|client_secret|token)=[^&\s"']+/gi, "$1=[redacted]");
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  return out.slice(0, 500);
}

const has = (ids: string[], ...any: string[]) => any.some((a) => ids.includes(a));

export function errorFromResponse(
  platform: Source,
  status: number,
  body: unknown,
  secrets: (string | undefined)[] = [],
): PlatformError {
  const b = (body ?? {}) as Record<string, any>;
  const e = b.error;
  const ids: string[] = [];
  if (typeof e === "string") ids.push(e);
  else if (e && typeof e === "object") {
    // YouTube: error.errors[].reason + status; TikTok: error.code string; Instagram: numeric code + subcode.
    for (const v of [e.code, e.status, e.type, e.error_subcode]) if (v != null) ids.push(String(v));
    for (const x of e.errors ?? []) if (x?.reason) ids.push(String(x.reason));
  }
  const msg = typeof e === "string" ? (b.error_description ?? e) : (e?.message ?? `HTTP ${status}`);
  const code = ids[0];

  let kind: ErrorKind;
  // OUR Zernio key is wrong or was rotated, not the user's login: never tell users to reconnect
  if (has(ids, "invalid_credentials", "missing_credentials")) kind = "transient";
  else if (status === 401 || has(ids, "invalid_grant", "access_token_invalid", "token_expired", "scope_not_authorized", "190", "UNAUTHENTICATED", "authError", "reconnect_required", "account_reconnect_required", "account_disconnected")) kind = "auth";
  else if (has(ids, "quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded", "spam_risk_too_many_posts", "reached_active_user_cap", "2207042", "usage_limit_reached", "payment_required")) kind = "quota";
  else if (status === 429 || has(ids, "rate_limit_exceeded", "rateLimitExceeded", "userRateLimitExceeded", "4", "17", "32", "613")) kind = "rate_limit";
  // idempotency_conflict: the first request with this key is still running, so try again later.
  else if (status >= 500 || has(ids, "idempotency_conflict")) kind = "transient";
  else if (status >= 400) kind = "invalid";
  else kind = "unknown";
  return new PlatformError(kind, platform, redact(`${status} ${msg}`, secrets), status, code);
}

function delayMs(attempt: number, retryAfter: string | null | undefined): number {
  if (retryAfter) {
    const s = Number(retryAfter);
    const ms = Number.isFinite(s) ? s * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(ms) && ms >= 0) return Math.min(ms, 60_000);
  }
  return Math.min(500 * 2 ** attempt, 30_000) * (0.5 + Math.random() / 2);
}

export async function request(url: string, init: RequestInit, o: HttpOpts): Promise<Response> {
  const doFetch = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const retries = o.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    let netErr: unknown;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
    } catch (e) {
      netErr = e;
    }
    if (res && (res.ok || o.accept?.includes(res.status))) return res;

    const retryable = !res || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) {
      if (!res) {
        throw new PlatformError("transient", o.platform, redact(`network error: ${(netErr as Error)?.message ?? netErr}`, o.secrets));
      }
      const text = await res.text().catch(() => "");
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { parsed = undefined; }
      throw errorFromResponse(o.platform, res.status, parsed, o.secrets);
    }
    await res?.text().catch(() => "");
    await sleep(delayMs(attempt, res?.headers.get("retry-after")));
  }
}
