import type { MetadataRoute } from "next";
import { publicEnv } from "@/lib/env";

const PAGES = ["/", "/terms", "/privacy", "/refunds", "/cookies", "/accessibility", "/licenses", "/login", "/signup"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((path) => ({ url: new URL(path, publicEnv.NEXT_PUBLIC_SITE_URL).href }));
}
