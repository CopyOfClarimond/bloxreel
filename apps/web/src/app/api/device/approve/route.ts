import { z } from "zod";
import { route } from "@/lib/api";
import { decideDeviceCode } from "@/lib/server/device";
import { fail } from "@/lib/server/guard";

// Browser route (cookie session): the signed-in user approves or denies the code shown on their PC.
export const POST = route({
  schema: z.object({ code: z.string().min(9).max(9), approve: z.boolean() }),
  limit: "api",
  auth: "user",
  handler: async ({ body, userId }) => {
    const r = await decideDeviceCode(userId ?? "demo-user", body.code, body.approve);
    if (r.ok) return Response.json({ ok: true });
    return r.error === "unavailable" ? fail(503, "Service not configured") : fail(400, "Code not found or expired");
  },
});
