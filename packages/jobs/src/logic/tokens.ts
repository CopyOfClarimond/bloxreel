import type { Tokens } from "@bloxreel/platforms";
import type { Deps, SocialRow } from "../deps";
import { MIN } from "./common";

const SKEW_MS = 5 * MIN;

async function refreshAndSave(d: Deps, social: SocialRow, t: Tokens): Promise<Tokens> {
  const next = await d.platforms[social.platform].refresh(t);
  // Providers may omit a new refresh token; keep the old one.
  const merged: Tokens = { ...next, refreshToken: next.refreshToken ?? t.refreshToken, accountId: next.accountId ?? t.accountId };
  await d.db.saveTokens(social.id, {
    accessEnc: d.crypto.encrypt(merged.accessToken),
    refreshEnc: merged.refreshToken ? d.crypto.encrypt(merged.refreshToken) : null,
    expiresAt: merged.expiresAt ?? null,
    keyVersion: d.crypto.keyVersion,
  });
  return merged;
}

export function decryptTokens(d: Deps, s: SocialRow): Tokens {
  if (!s.accessEnc) throw Object.assign(new Error("no access token"), { name: "PlatformError", kind: "auth" });
  return {
    accessToken: d.crypto.decrypt(s.accessEnc),
    refreshToken: s.refreshEnc ? d.crypto.decrypt(s.refreshEnc) : undefined,
    expiresAt: s.expiresAt ?? undefined,
    accountId: s.platformUserId,
  };
}

/** Decrypt; refresh (and re-encrypt + save) when expiring within 5 min or when `force`. */
export async function getFreshTokens(d: Deps, s: SocialRow, force = false): Promise<Tokens> {
  const t = decryptTokens(d, s);
  const expiring = t.expiresAt !== undefined && t.expiresAt - d.now() < SKEW_MS;
  return force || expiring ? refreshAndSave(d, s, t) : t;
}
