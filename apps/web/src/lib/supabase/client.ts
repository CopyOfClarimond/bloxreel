import { createBrowserClient } from "@supabase/ssr";
import { features, publicEnv } from "@/lib/env";

export function createBrowserSupabase() {
  if (!features.supabase) return null;
  return createBrowserClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL!, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
}
