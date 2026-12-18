import { createHash } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { isDemo, publicEnv, serverEnv } from "@/lib/env";
import { limit, type LimitName } from "@/lib/ratelimit";
import { killSwitch } from "@/lib/server/kill";
import { createServerSupabase } from "@/lib/supabase/server";

type Auth = "user" | "admin" | "none";
type Ctx<S extends z.ZodTypeAny> = { body: z.infer<S>; userId: string | null; ip: string; req: Request };
type Opts<S extends z.ZodTypeAny> = {
  schema: S;
  limit?: LimitName;
  auth?: Auth;
  handler: (ctx: Ctx<S>) => Promise<Response> | Response;
};

const fail = (status: number, error: string, extra?: object, headers?: HeadersInit) =>
  Response.json({ error, ...extra }, { status, headers });

// SHA-256 of pepper + value: stable id for trial claims without storing the raw value.
export const hashId = (value: string) =>
  createHash("sha256")
    .update((serverEnv().HASH_PEPPER ?? "") + value)
    .digest("hex");

export function route<S extends z.ZodTypeAny>({ schema, limit: limitName, auth = "none", handler }: Opts<S>) {
  return async (req: Request): Promise<Response> => {
    try {
      const origin = req.headers.get("origin");
      if (!origin || (origin !== new URL(publicEnv.NEXT_PUBLIC_SITE_URL).origin && origin !== new URL(req.url).origin)) {
        return fail(403, "Forbidden");
      }
      if ((await killSwitch()) === "all") return fail(503, "Temporarily unavailable");

      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      let userId: string | null = null;
      // Demo mode has no auth backend: handlers see userId null and must answer with demo data.
      if (auth !== "none" && !isDemo) {
        const supabase = await createServerSupabase();
        const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
        if (!data.user) return fail(401, "Sign in first");
        userId = data.user.id;
        if (auth === "admin") {
          const { data: p } = await supabase!.from("profiles").select("is_admin").eq("id", userId).single();
          if (!p?.is_admin) return fail(403, "Forbidden");
        }
      }

      if (limitName) {
        const r = await limit(limitName, userId ?? ip);
        if (!r.ok) return fail(429, "Too many requests", undefined, { "Retry-After": String(r.retryAfterS) });
      }

      const raw = await req.text();
      if (raw.length > 64 * 1024) return fail(413, "Request too large");
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        json = undefined;
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) return fail(400, "Invalid request", { fields: parsed.error.flatten().fieldErrors });

      return await handler({ body: parsed.data, userId, ip, req });
    } catch (e) {
      Sentry.captureException(e);
      return fail(500, "Something went wrong");
    }
  };
}
