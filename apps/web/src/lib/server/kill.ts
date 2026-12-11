import { serverEnv } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";

export type Kill = "none" | "batches" | "signups" | "all";
const KILL_TTL_MS = 15_000;
let killCache: { v: Kill; at: number } | null = null;

// Env KILL_SWITCH wins when set; otherwise the app_settings row (spend-watch and the admin page write it). Cached 15 s.
export async function killSwitch(now = Date.now()): Promise<Kill> {
  const env = serverEnv().KILL_SWITCH;
  if (env) return env;
  if (killCache && now - killCache.at < KILL_TTL_MS) return killCache.v;
  let v: Kill = "none";
  try {
    const db = createAdminSupabase();
    const { data } = (await db?.from("app_settings").select("value").eq("key", "kill_switch").maybeSingle()) ?? { data: null };
    if (data?.value === "batches" || data?.value === "signups" || data?.value === "all") v = data.value;
  } catch {
    // fail open: a settings read error must not take the whole API down
  }
  killCache = { v, at: now };
  return v;
}
export const resetKillCache = () => {
  killCache = null;
};
