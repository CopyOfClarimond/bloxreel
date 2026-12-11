import { createAdminSupabase } from "@/lib/supabase/admin";

export { DELETED_MSG } from "@/lib/deletedMsg";
export const DELETED_LOGIN = "/login?error=deleted";

// Single check for every entry point (sign-in callback, app session, desktop device token). Fails open when there is no DB (demo).
export async function isDeleted(userId: string): Promise<boolean> {
  const db = createAdminSupabase();
  if (!db) return false;
  const { data } = await db.from("profiles").select("deleted_at").eq("id", userId).maybeSingle();
  return !!data?.deleted_at;
}
