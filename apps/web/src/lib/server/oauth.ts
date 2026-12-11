import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createInstagram, createTikTok, createYouTube, decryptToken, parseKey, type KeyRing, type Tokens } from "@bloxreel/platforms";
import { publicEnv, serverEnv } from "@/lib/env";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export const PLATFORMS = ["youtube", "tiktok", "instagram"] as const;
export type SocialPlatform = (typeof PLATFORMS)[number];
export const isPlatform = (p: string): p is SocialPlatform => (PLATFORMS as readonly string[]).includes(p);

// TOKEN_KEYS="1:base64,2:base64": highest version encrypts, all can decrypt.
export function parseKeyRing(raw: string | undefined): KeyRing | null {
  if (!raw?.trim()) return null;
  const keys: Record<number, Buffer> = {};
  for (const part of raw.split(",")) {
    const m = /^\s*(\d+):(.+)$/.exec(part);
    if (!m) throw new Error("TOKEN_KEYS must look like 1:base64,2:base64");
    keys[Number(m[1])] = parseKey(m[2]);
  }
  return { keys, current: Math.max(...Object.keys(keys).map(Number)) };
}

export const keyRing = () => parseKeyRing(serverEnv().TOKEN_KEYS);

// --- state cookie: signed payload binds state + PKCE verifier + user + platform for 10 minutes ---
export type StatePayload = { state: string; verifier: string; platform: SocialPlatform; userId: string; exp: number };

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const mac = (body: string, secret: Buffer | string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signState(p: StatePayload, secret: Buffer | string): string {
  const body = b64(JSON.stringify(p));
  return `${body}.${mac(body, secret)}`;
}

export function verifyState(cookie: string | undefined, secret: Buffer | string, now = Date.now()): StatePayload | null {
  const [body, sig, extra] = (cookie ?? "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(body, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as StatePayload;
    return p.exp > now ? p : null;
  } catch {
    return null;
  }
}

// Signing secret: the current token key; falls back to the hash pepper (demo / unconfigured).
export function stateSecret(): Buffer | string {
  const ring = keyRing();
  return ring ? ring.keys[ring.current] : (serverEnv().HASH_PEPPER ?? "dev-only-state-secret");
}

export const cookieName = (p: SocialPlatform) => `oauth_${p}`;
export const redirectUri = (p: SocialPlatform) => `${publicEnv.NEXT_PUBLIC_SITE_URL}/api/social/${p}/callback`;

export function newState(platform: SocialPlatform, userId: string): StatePayload {
  return { state: randomBytes(16).toString("base64url"), verifier: randomBytes(32).toString("base64url"), platform, userId, exp: Date.now() + 10 * 60_000 };
}

// verify: TikTok documents a hex-encoded SHA-256 challenge (not base64url like Google); confirm against a sandbox app.
const challenge = (platform: SocialPlatform, verifier: string) =>
  createHash("sha256").update(verifier).digest(platform === "tiktok" ? "hex" : "base64url");

function creds(p: SocialPlatform): { id: string; secret: string } | null {
  const e = serverEnv();
  const [id, secret] =
    p === "youtube" ? [e.GOOGLE_YT_CLIENT_ID, e.GOOGLE_YT_CLIENT_SECRET] : p === "tiktok" ? [e.TIKTOK_CLIENT_KEY, e.TIKTOK_CLIENT_SECRET] : [e.META_APP_ID, e.META_APP_SECRET];
  return id && secret ? { id, secret } : null;
}
export const oauthConfigured = (p: SocialPlatform) => !!creds(p);

// Minimal scopes, BACKEND.md §9.
const SCOPES = {
  youtube: ["youtube.upload", "youtube.readonly", "yt-analytics.readonly"].map((s) => `https://www.googleapis.com/auth/${s}`).join(" "),
  tiktok: "user.info.basic,video.publish,video.upload,video.list",
  instagram: "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights",
} as const;

export function authorizeUrl(p: SocialPlatform, s: StatePayload): string {
  const c = creds(p);
  if (!c) throw new Error("platform not configured");
  const q = new URLSearchParams();
  const pkce = () => {
    q.set("code_challenge", challenge(p, s.verifier));
    q.set("code_challenge_method", "S256");
  };
  if (p === "youtube") {
    q.set("client_id", c.id);
    q.set("access_type", "offline");
    q.set("prompt", "consent");
    pkce();
  } else if (p === "tiktok") {
    q.set("client_key", c.id);
    pkce(); // TikTok requires it
  } else {
    q.set("client_id", c.id);
  }
  q.set("redirect_uri", redirectUri(p));
  q.set("response_type", "code");
  q.set("scope", SCOPES[p]);
  q.set("state", s.state);
  const base = { youtube: "https://accounts.google.com/o/oauth2/v2/auth", tiktok: "https://www.tiktok.com/v2/auth/authorize/", instagram: "https://www.instagram.com/oauth/authorize" }[p];
  return `${base}?${q}`;
}

export type Exchanged = { tokens: Tokens; platformUserId: string; handle: string | null; scopes: string[] };

async function json(res: Response, what: string): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  // Never echo the body: it can contain tokens or codes.
  if (!res.ok) throw new Error(`${what} failed (${res.status})`);
  return (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o), signal: AbortSignal.timeout(15_000) });
const get = (url: string, token: string) => fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
const expiry = (s: unknown) => (typeof s === "number" ? Date.now() + s * 1000 : undefined);

// shortcut: the platforms package has refresh/publish only, so the first code exchange lives here
export async function exchangeCode(p: SocialPlatform, code: string, verifier: string): Promise<Exchanged> {
  const c = creds(p);
  if (!c) throw new Error("platform not configured");
  if (p === "youtube") {
    const t = await json(await fetch("https://oauth2.googleapis.com/token", form({ code, client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri(p), grant_type: "authorization_code", code_verifier: verifier })), "youtube token");
    const ch = await json(await get("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", t.access_token), "youtube channel");
    const item = ch.items?.[0];
    if (!item?.id) throw new Error("no youtube channel");
    return { tokens: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: expiry(t.expires_in) }, platformUserId: item.id, handle: item.snippet?.title ?? null, scopes: String(t.scope ?? "").split(" ").filter(Boolean) };
  }
  if (p === "tiktok") {
    const t = await json(await fetch("https://open.tiktokapis.com/v2/oauth/token/", form({ client_key: c.id, client_secret: c.secret, code, grant_type: "authorization_code", redirect_uri: redirectUri(p), code_verifier: verifier })), "tiktok token");
    const u = await json(await get("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", t.access_token), "tiktok user");
    return { tokens: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: expiry(t.expires_in), accountId: t.open_id }, platformUserId: t.open_id, handle: u.data?.user?.display_name ?? null, scopes: String(t.scope ?? "").split(",").filter(Boolean) };
  }
  const short = await json(await fetch("https://api.instagram.com/oauth/access_token", form({ client_id: c.id, client_secret: c.secret, grant_type: "authorization_code", redirect_uri: redirectUri(p), code: code.replace(/#_$/, "") })), "instagram token");
  const first = short.data?.[0] ?? short; // verify: Meta returns either {data:[{...}]} or a flat object
  const long = await json(await fetch(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: c.secret, access_token: first.access_token })}`, { signal: AbortSignal.timeout(15_000) }), "instagram long token");
  const me = await json(await get("https://graph.instagram.com/v23.0/me?fields=user_id,username", long.access_token), "instagram me");
  const id = String(me.user_id ?? first.user_id);
  return { tokens: { accessToken: long.access_token, expiresAt: expiry(long.expires_in), accountId: id }, platformUserId: id, handle: me.username ?? null, scopes: String(first.permissions ?? SCOPES.instagram).split(",").filter(Boolean) };
}

export function cookieOf(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
}

// Revoke at the platform (best effort) then delete the rows. Returns how many accounts were removed.
export async function disconnectAccounts(db: Db, userId: string, platform?: SocialPlatform, accountId?: string): Promise<number> {
  let q = db.from("social_accounts").select("id, platform, access_enc, refresh_enc").eq("user_id", userId);
  if (platform) q = q.eq("platform", platform);
  if (accountId) q = q.eq("id", accountId);
  const { data: rows } = await q;
  const ring = keyRing();
  const e = serverEnv();
  for (const r of rows ?? []) {
    try {
      if (!ring || !r.access_enc) continue;
      const tokens: Tokens = { accessToken: decryptToken(r.access_enc, ring.keys), refreshToken: r.refresh_enc ? decryptToken(r.refresh_enc, ring.keys) : undefined };
      if (r.platform === "youtube" && e.GOOGLE_YT_CLIENT_ID && e.GOOGLE_YT_CLIENT_SECRET) await createYouTube({ clientId: e.GOOGLE_YT_CLIENT_ID, clientSecret: e.GOOGLE_YT_CLIENT_SECRET }).revoke(tokens);
      else if (r.platform === "tiktok" && e.TIKTOK_CLIENT_KEY && e.TIKTOK_CLIENT_SECRET) await createTikTok({ clientKey: e.TIKTOK_CLIENT_KEY, clientSecret: e.TIKTOK_CLIENT_SECRET }).revoke(tokens);
      else if (r.platform === "instagram") await createInstagram().revoke(tokens);
    } catch {
      // Revoke is best effort: the user wants the account gone either way.
    }
  }
  const ids = (rows ?? []).map((r) => r.id);
  if (ids.length) await db.from("social_accounts").delete().in("id", ids).eq("user_id", userId);
  return ids.length;
}

// /api/social/<platform>/<action>
export function platformFromUrl(req: Request): SocialPlatform | null {
  const p = new URL(req.url).pathname.split("/")[3] ?? "";
  return isPlatform(p) ? p : null;
}
