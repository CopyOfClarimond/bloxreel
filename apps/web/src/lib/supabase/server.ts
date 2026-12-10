import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { features, publicEnv } from "@/lib/env";

export async function createServerSupabase() {
  if (!features.supabase) return null;
  const store = await cookies();
  return createServerClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL!, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(list) {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Server Components can't set cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}
