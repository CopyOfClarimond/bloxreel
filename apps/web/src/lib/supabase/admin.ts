import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "@/lib/env";

// Service role bypasses RLS: server code only, never import from a client component.
export function createAdminSupabase() {
  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY || serverEnv().SUPABASE_ADMIN_KEY;
  if (!key || !publicEnv.NEXT_PUBLIC_SUPABASE_URL) return null;
  return createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
}
