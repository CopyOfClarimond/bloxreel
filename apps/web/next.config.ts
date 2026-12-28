import path from "node:path";
import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

// Without these the site still starts: in demo mode with sample data, with unsalted ids, with jobs dropped
// or with links to localhost. Never on the live site.
if (process.env.VERCEL_ENV === "production") {
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "HASH_PEPPER", "TRIGGER_SECRET_KEY", "NEXT_PUBLIC_SITE_URL"].filter((k) => !process.env[k]);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_ADMIN_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  // A typing mistake here would silently mean test payments, or no emergency stop.
  if (process.env.PADDLE_API_KEY && !["sandbox", "production"].includes(process.env.PADDLE_ENV ?? "")) missing.push("PADDLE_ENV (sandbox or production)");
  if (!["", "batches", "signups", "all"].includes(process.env.KILL_SWITCH ?? "")) missing.push("KILL_SWITCH (empty, batches, signups or all)");
  if (missing.length) throw new Error(`Live build stopped. Missing on Vercel: ${missing.join(", ")}`);
}

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://challenges.cloudflare.com https://cdn.paddle.com https://sandbox-cdn.paddle.com https://accounts.google.com https://us-assets.i.posthog.com`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com https://cdn.paddle.com https://sandbox-cdn.paddle.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' blob: https://*.supabase.co wss://*.supabase.co https://*.posthog.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://challenges.cloudflare.com https://*.paddle.com",
  "frame-src https://challenges.cloudflare.com https://*.paddle.com https://accounts.google.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self' https://accounts.google.com",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]),
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  // Installer lives on GitHub Releases (CI uploads it as desktop-latest). Override with DESKTOP_DOWNLOAD_URL (e.g. R2/CDN at launch).
  redirects: async () => [{
    source: "/download/BloxReel-Setup.exe",
    destination: process.env.DESKTOP_DOWNLOAD_URL || "https://github.com/CopyOfClarimond/bloxreel/releases/download/desktop-latest/BloxReel-Setup.exe",
    permanent: false,
  }],
  transpilePackages: ["@bloxreel/shared"],
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: path.join(__dirname, "../.."), // workspace root; also stops a stray package.json in the home folder confusing detection
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
