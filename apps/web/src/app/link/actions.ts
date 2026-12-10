"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { createServerSupabase } from "@/lib/supabase/server";

export type DecideResult = { ok: true } | { ok: false; error: "invalid" | "limit" | "auth" | "unavailable" };

const codeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/i);

export async function decideDevice(code: string, approve: boolean): Promise<DecideResult> {
  const parsed = codeSchema.safeParse(code);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await limit("api", ip)).ok) return { ok: false, error: "limit" };

  if (isDemo) return { ok: true };

  const supabase = await createServerSupabase();
  const user = (await supabase?.auth.getUser())?.data.user;
  if (!user) return { ok: false, error: "auth" };

  // marks device_codes.approved_at for the signed-in user in the desktop-link step
  void approve;
  return { ok: false, error: "unavailable" };
}
