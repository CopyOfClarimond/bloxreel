import { mergeMetrics } from "@bloxreel/platforms";
import type { Deps, SocialRow, StatsTarget } from "../deps";
import { DAY, HOUR, MIN, markNeedsReconnect, platformErrorKind } from "./common";

const SLACK = 5 * MIN;

/** Posts read at the same time: one by one, the 15 minutes of a run end before a few hundred customers are done. */
const AT_ONCE = 8;

/** ≤7 days every 6 h (we keep three snapshots, the platforms refresh daily), older daily. */
export function statsIntervalMs(ageMs: number): number {
  return ageMs <= 7 * DAY ? 6 * HOUR : DAY;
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

/** YouTube's deep stats cost two extra calls and change once a day: only on the first read of each day of the post's life. */
export function wantsDeepStats(t: StatsTarget, now: number): boolean {
  const day = (ms: number) => Math.floor((ms - t.post.slotAt!) / DAY);
  return t.post.platform !== "youtube" || t.lastStatsAt === null || day(now) > day(t.lastStatsAt);
}

export async function pullStats(d: Deps): Promise<{ fetched: number; skipped: number; failed: number }> {
  const now = d.now();
  if (!d.config.postingEnabled) return { fetched: 0, skipped: 0, failed: 0 };
  const targets = await d.db.listPostsForStats(now - 30 * DAY);
  const out = { fetched: 0, skipped: 0, failed: 0 };
  const socials = new Map<string, SocialRow | null>(); // a few accounts own all the posts
  // Longest ago first: a run that is cut off must not always miss the same posts.
  const due = targets.filter((t) => statsDue(t, now)).sort((a, b) => (a.lastStatsAt ?? 0) - (b.lastStatsAt ?? 0));
  out.skipped = targets.length - due.length;
  const read = async (t: StatsTarget) => {
    const p = t.post;
    try {
      const sid = p.socialAccountId;
      if (sid && !socials.has(sid)) socials.set(sid, await d.db.getSocial(sid));
      const social = (sid && socials.get(sid)) || null;
      if (!social || social.status !== "active") { out.skipped++; return; }
      try {
        const ageMs = now - p.slotAt!;
        const m = await d.platforms[p.platform].stats(
          p.platformPostId!, wantsDeepStats(t, now) ? { accountId: social.zernioAccountId, durationS: t.durationS, ageMs } : undefined,
        );
        await d.db.insertMetric(p.id, p.userId, checkpointFor(ageMs), mergeMetrics(t.stored, m));
        out.fetched++;
      } catch (e) {
        if (platformErrorKind(e) === "auth") await markNeedsReconnect(d, social);
        throw e;
      }
    } catch (e) {
      out.failed++;
      d.logger.warn("pull-stats failed for post", { postId: p.id, error: e instanceof Error ? e.message : String(e) });
    }
  };
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map(read));
  return out;
}
