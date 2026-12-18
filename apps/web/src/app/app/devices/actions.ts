"use server";

import { z } from "zod";
import { isDemo } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

/** Cuts a PC off at once (its token stops working). "all" also ends every browser session. */
export async function revokeDevice(target: string): Promise<Result> {
  if (!z.union([z.literal("all"), z.string().uuid()]).safeParse(target).success && !isDemo) return { ok: false, error: "Invalid request" };
  if (isDemo) return { ok: true };
  const sb = await createServerSupabase();
  const user = (await sb?.auth.getUser())?.data.user;
  const db = createAdminSupabase();
  if (!sb || !user || !db) return { ok: false, error: "Sign in again" };
  if (target === "all") {
    // An approved code the PC has not picked up yet would still turn into a new token.
    const { error: codes } = await db.from("device_codes").delete().eq("user_id", user.id);
    if (codes) return { ok: false, error: "Couldn't do that. Nothing changed. Try again." };
  }
  let q = db.from("devices").update({ revoked_at: new Date().toISOString() }).eq("user_id", user.id).is("revoked_at", null);
  if (target !== "all") q = q.eq("id", target);
  const { error } = await q;
  if (error) return { ok: false, error: "Couldn't do that. Nothing changed. Try again." };
  if (target === "all") {
    const { error: out } = await sb.auth.signOut({ scope: "global" });
    if (out) return { ok: false, error: "Your PCs are signed out, but your browsers aren't. Try again." };
  }
  return { ok: true };
}
