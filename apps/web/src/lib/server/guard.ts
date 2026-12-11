import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { serverEnv } from "@/lib/env";
import { limit, type LimitName } from "@/lib/ratelimit";
import { requireDevice, type DeviceCtx } from "@/lib/server/device";
import { killSwitch } from "@/lib/server/kill";

// Desktop (Tauri) requests carry no Origin header, so route() from api.ts (origin check + cookie auth) cannot serve them.
// Auth here is the device token + install id; there is no CSRF surface because no cookies are read.

export const fail = (status: number, error: string, extra?: object, headers?: HeadersInit) =>
  Response.json({ error, ...extra }, { status, headers });

export const unavailable = () => fail(503, "Service not configured");

export { killSwitch, resetKillCache, type Kill } from "@/lib/server/kill";

type Opts<S extends z.ZodTypeAny> = {
  schema: S;
  limit: LimitName;
  device?: boolean;
  maxBytes?: number;
  handler: (ctx: { body: z.infer<S>; dev: DeviceCtx | null; ip: string; req: Request }) => Promise<Response> | Response;
};

export function desktopRoute<S extends z.ZodTypeAny>({ schema, limit: name, device = false, maxBytes = 64 * 1024, handler }: Opts<S>) {
  return async (req: Request): Promise<Response> => {
    try {
      if ((await killSwitch()) === "all") return fail(503, "Temporarily unavailable");
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

      let dev: DeviceCtx | null = null;
      if (device) {
        dev = await requireDevice(req);
        if (!dev) return fail(401, "Link this device again");
      }

      const r = await limit(name, dev?.userId ?? ip);
      if (!r.ok) return fail(429, "Too many requests", undefined, { "Retry-After": String(r.retryAfterS) });

      const raw = await req.text();
      if (raw.length > maxBytes) return fail(413, "Request too large");
      let json: unknown;
      try {
        json = raw ? JSON.parse(raw) : undefined;
      } catch {
        json = undefined;
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) return fail(400, "Invalid request", { fields: parsed.error.flatten() });

      return await handler({ body: parsed.data, dev, ip, req });
    } catch (e) {
      Sentry.captureException(e);
      return fail(500, "Something went wrong");
    }
  };
}
