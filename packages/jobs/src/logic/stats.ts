import type { Deps, StatsTarget } from "../deps";
import { DAY, HOUR, MIN, markNeedsReconnect, platformErrorKind } from "./common";
import { getFreshTokens } from "./tokens";

const SLACK = 5 * MIN;

/** ≤2 days hourly, ≤7 days every 6 h, older daily. */
export function statsIntervalMs(ageMs: number): number {
  return ageMs <= 2 * DAY ? HOUR : ageMs <= 7 * DAY ? 6 * HOUR : DAY;
}

export function checkpointFor(ageMs: number): "24h" | "72h" | "7d" {
  return ageMs < 2 * DAY ? "24h" : ageMs < 5 * DAY ? "72h" : "7d";
}

export function statsDue(t: StatsTarget, now: number): boolean {
  const slot = t.post.slotAt;
  if (slot === null || !t.post.platformPostId || slot > now) return false;
  if (t.lastStatsAt === null) return true;
  return now - t.lastStatsAt >= statsIntervalMs(now - slot) - SLACK;
}

export async function pullStats(d: Deps): Promise<{ fetched: number; skipped: number; failed: number }> {
  const now = d.now();
  const targets = await d.db.listPostsForStats(now - 30 * DAY);
  const out = { fetched: 0, skipped: 0, failed: 0 };
  for (const t of targets) {
    if (!statsDue(t, now)) { out.skipped++; continue; }
    const p = t.post;
    try {
      const social = p.socialAccountId ? await d.db.getSocial(p.socialAccountId) : null;
      if (!social || social.status !== "active") { out.skipped++; continue; }
      try {
        const tokens = await getFreshTokens(d, social);
        const m = await d.platforms[p.platform].stats(tokens, p.platformPostId!);
        await d.db.insertMetric(p.id, p.userId, checkpointFor(now - p.slotAt!), m);
        out.fetched++;
      } catch (e) {
        if (platformErrorKind(e) === "auth") await markNeedsReconnect(d, social);
        throw e;
      }
    } catch (e) {
      out.failed++;
      d.logger.warn("pull-stats failed for post", { postId: p.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
