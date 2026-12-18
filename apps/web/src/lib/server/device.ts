import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { hashId } from "@/lib/api";
import { isDemo, publicEnv } from "@/lib/env";
import { isDeleted } from "@/lib/server/deleted";
import { enqueue } from "@/lib/server/hooks";
import { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export const INTERVAL_S = 5;
export const EXPIRES_IN_S = 600;
// A-HJ-NP-Z2-9: no I, O, 0, 1 (look-alikes).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const USER_CODE_RE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function genUserCode(): string {
  const c = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

export const genSecret = () => randomBytes(32).toString("base64url");

export type PollState = "pending" | "slow_down" | "expired" | "denied" | "approved";
export type CodeRow = { user_id: string | null; approved_at: string | null; expires_at: string; denied_at: string | null };

export function pollDecision(row: CodeRow | null, now: number, sinceLastPollMs: number | null): PollState {
  if (!row) return "expired";
  if (row.denied_at) return "denied";
  if (new Date(row.expires_at).getTime() <= now) return "expired";
  if (row.approved_at && row.user_id) return "approved";
  // 500 ms jitter tolerance so a client polling exactly every interval is never throttled
  if (sinceLastPollMs !== null && sinceLastPollMs < INTERVAL_S * 1000 - 500) return "slow_down";
  return "pending";
}

// shortcut: per-instance memory, so slow_down is best-effort across serverless instances; move to Upstash if abused
const lastPoll = new Map<string, number>();
// Demo mode has no database: remember codes in memory so the PC waits for the real Approve click on the same code.
// On globalThis: Next loads server actions and route handlers as separate module copies, so a plain module Map isn't shared.
type DemoCode = { userCode: string; state: "pending" | "approved" | "denied" };
const g = globalThis as typeof globalThis & { __demoDeviceCodes?: Map<string, DemoCode> };
const demoCodes = (g.__demoDeviceCodes ??= new Map<string, DemoCode>()); // key: deviceCode

export async function startDevice(db: Db | null, input: { installId: string; deviceName: string }) {
  const deviceCode = genSecret();
  let userCode = genUserCode();
  if (!isDemo && db) {
    await db.from("device_codes").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString()); // nothing else removes old codes
    for (let i = 0; ; i++) {
      const { error } = await db.from("device_codes").insert({
        device_code_hash: hashId(deviceCode),
        user_code: userCode,
        install_id_hash: hashId(input.installId),
        device_name: input.deviceName.trim().slice(0, 60),
        expires_at: new Date(Date.now() + EXPIRES_IN_S * 1000).toISOString(),
      });
      if (!error) break;
      if (error.code !== "23505" || i >= 3) throw new Error(`device_codes insert: ${error.message}`);
      userCode = genUserCode(); // user_code collision
    }
  }
  if (isDemo) {
    if (demoCodes.size > 500) demoCodes.clear();
    demoCodes.set(deviceCode, { userCode, state: "pending" });
  }
  return {
    deviceCode,
    userCode,
    verificationUrl: `${publicEnv.NEXT_PUBLIC_SITE_URL}/link?code=${userCode}`,
    intervalS: INTERVAL_S,
    expiresIn: EXPIRES_IN_S,
  };
}

export type PollResult =
  | { status: "pending" | "slow_down" | "expired" | "denied" }
  | { status: "approved"; deviceToken: string; userEmail: string };

export async function pollDevice(db: Db | null, deviceCode: string): Promise<PollResult> {
  if (isDemo || !db) {
    const d = demoCodes.get(deviceCode);
    if (!d) return { status: "expired" };
    if (d.state === "pending") return { status: "pending" };
    demoCodes.delete(deviceCode);
    return d.state === "denied" ? { status: "denied" } : { status: "approved", deviceToken: "demo-device-token", userEmail: "demo@bloxreel.test" };
  }

  const h = hashId(deviceCode);
  const now = Date.now();
  const prev = lastPoll.get(h);
  lastPoll.set(h, now);
  if (lastPoll.size > 5000) lastPoll.clear(); // bound memory

  const { data: row } = await db
    .from("device_codes")
    .select("id, user_id, approved_at, expires_at, denied_at, install_id_hash, device_name")
    .eq("device_code_hash", h)
    .maybeSingle();
  const state = pollDecision(row, now, prev === undefined ? null : now - prev);
  if (state !== "approved" || !row) return { status: state === "approved" ? "expired" : state };

  // Delete first so two racing polls cannot both mint a token.
  const { data: gone } = await db.from("device_codes").delete().eq("id", row.id).select("id");
  if (!gone?.length) return { status: "expired" };

  const deviceToken = genSecret();
  const { error } = await db.from("devices").insert({
    user_id: row.user_id,
    name: row.device_name,
    install_id_hash: row.install_id_hash,
    token_hash: hashId(deviceToken),
    last_seen_at: new Date().toISOString(),
  });
  if (error) throw new Error(`devices insert: ${error.message}`);
  const { data: p } = await db.from("profiles").select("email").eq("id", row.user_id).maybeSingle();
  lastPoll.delete(h);
  return { status: "approved", deviceToken, userEmail: p?.email ?? "" };
}

export type DecideResult = { ok: true } | { ok: false; error: "invalid" | "unavailable" };

export async function decideDeviceCode(userId: string, userCode: string, approve: boolean): Promise<DecideResult> {
  const code = userCode.trim().toUpperCase();
  if (!USER_CODE_RE.test(code)) return { ok: false, error: "invalid" };
  if (isDemo) {
    const d = [...demoCodes.values()].find((x) => x.userCode === code && x.state === "pending");
    if (!d) return { ok: false, error: "invalid" };
    d.state = approve ? "approved" : "denied";
    return { ok: true };
  }
  const db = createAdminSupabase();
  if (!db) return { ok: false, error: "unavailable" };

  // `.is("user_id", null)` + `.is("denied_at", null)` make the decision one-shot.
  const patch = approve ? { user_id: userId, approved_at: new Date().toISOString() } : { denied_at: new Date().toISOString() };
  const { data } = await db
    .from("device_codes")
    .update(patch)
    .eq("user_code", code)
    .is("user_id", null)
    .is("denied_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("id, device_name");
  if (!data?.length) return { ok: false, error: "invalid" };
  await db.from("audit_log").insert({ user_id: userId, action: approve ? "device_link" : "device_link_denied", meta: {} });
  if (approve) {
    // "Was this you?" mail. A failed enqueue must not undo a successful link.
    await enqueue("send-email", { kind: "new_sign_in", userId, device: data[0]!.device_name, time: new Date().toUTCString(), ref: code }).catch(() => undefined);
  }
  return { ok: true };
}

export type DeviceCtx = { deviceId: string; userId: string };
export type DeviceRow = { id: string; user_id: string; install_id_hash: string; revoked_at: string | null };

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Pure core: token must exist, not be revoked, and be bound to the same install id.
export function matchDevice(row: DeviceRow | null, installIdHash: string): DeviceCtx | null {
  if (!row || row.revoked_at || !same(row.install_id_hash, installIdHash)) return null;
  return { deviceId: row.id, userId: row.user_id };
}

export async function requireDevice(req: Request): Promise<DeviceCtx | null> {
  const token = /^Bearer (\S{20,128})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const install = req.headers.get("x-install-id") ?? "";
  if (!token || !install || install.length > 64) return null;
  if (isDemo) return { deviceId: "demo-device", userId: "demo-user" };
  const db = createAdminSupabase();
  if (!db) return null;
  const { data, error } = await db
    .from("devices")
    .select("id, user_id, install_id_hash, revoked_at")
    .eq("token_hash", hashId(token))
    .maybeSingle();
  if (error) throw new Error(`devices read: ${error.message}`); // 500, not 401: a database hiccup must not unlink the PC
  const ctx = matchDevice(data, hashId(install));
  if (!ctx) return null;
  if (await isDeleted(ctx.userId)) return null;
  await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", ctx.deviceId);
  return ctx;
}
