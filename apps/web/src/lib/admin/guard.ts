import "server-only";
import { notFound } from "next/navigation";
import { isDemo } from "@/lib/env";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";

export type AdminUser = { id: string; email: string };

// Hides /admin behind a 404 for everyone but profiles.is_admin.
export async function requireAdmin(): Promise<AdminUser> {
  if (isDemo) return { id: "demo-admin", email: "admin@demo.local" };
  const sb = await createServerSupabase();
  const { data } = (await sb?.auth.getUser()) ?? { data: { user: null } };
  const user = data.user;
  if (!user) notFound();
  const admin = createAdminSupabase();
  const { data: profile } = (await admin?.from("profiles").select("is_admin").eq("id", user.id).maybeSingle()) ?? {
    data: null,
  };
  if (!profile?.is_admin) notFound();
  return { id: user.id, email: user.email ?? "" };
}
