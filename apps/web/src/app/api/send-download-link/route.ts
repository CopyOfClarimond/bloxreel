import { z } from "zod";
import { route } from "@/lib/api";
import { isDemo } from "@/lib/env";

export const POST = route({
  schema: z.object({ email: z.string().email() }),
  limit: "downloadLink",
  auth: "user",
  handler: () => {
    if (isDemo) return Response.json({ ok: true, demo: true });
    // wired to Resend in the email step
    return Response.json({ ok: true });
  },
});
