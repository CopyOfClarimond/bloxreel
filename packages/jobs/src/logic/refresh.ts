import type { Deps } from "../deps";
import { DAY, markNeedsReconnect, platformErrorKind } from "./common";
import { getFreshTokens } from "./tokens";

/** YouTube testing-mode tokens and anything else expiring within 24 h. */
export async function refreshTokens(d: Deps): Promise<{ refreshed: number; reconnect: number; failed: number }> {
  const socials = await d.db.listSocialsExpiring(d.now() + DAY);
  const out = { refreshed: 0, reconnect: 0, failed: 0 };
  for (const s of socials) {
    try {
      await getFreshTokens(d, s, true);
      out.refreshed++;
    } catch (e) {
      if (platformErrorKind(e) === "auth") {
        await markNeedsReconnect(d, s);
        out.reconnect++;
      } else {
        out.failed++;
        d.logger.warn("token refresh failed", { socialId: s.id, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return out;
}
