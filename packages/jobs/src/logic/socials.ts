import type { Deps } from "../deps";

/** Daily. Removes accounts we may no longer keep, and ones only Zernio still has: we pay for each of those, and it keeps access to the user's channel. */
export async function tidySocials(d: Deps): Promise<{ stale: number; orphans: number }> {
  const out = { stale: 0, orphans: 0 };
  await d.db.forgetOrphanStats();
  if (!d.config.postingEnabled) return out;
  const attempt = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      d.logger.error(`tidy socials: ${what} failed`, { error: e instanceof Error ? e.message : String(e) }); // tried again tomorrow
    }
  };

  for (const a of await d.db.listStaleSocials()) {
    await attempt("stale account", async () => {
      if (a.zernioAccountId) await d.zernioAccounts.remove(a.zernioAccountId);
      await d.db.disconnectSocials(a.userId, [a.id]);
      out.stale++;
    });
  }

  // shortcut: one Zernio call per connected user per day; ask for all accounts at once when that gets slow.
  const live: string[] = [];
  for (const p of await d.db.listSocialProfiles()) await attempt("list", async () => void live.push(...(await d.zernioAccounts.list(p))));
  // Read after the list, so an account being connected right now has time to reach our table.
  const known = await d.db.knownZernioIds(live);
  for (const id of live.filter((x) => !known.has(x))) {
    await attempt("orphan account", async () => {
      await d.zernioAccounts.remove(id);
      out.orphans++;
    });
  }
  return out;
}
