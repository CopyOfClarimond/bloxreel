import type { PostMeta } from "./types";

export function caption(meta: PostMeta, max: number): string {
  const tags = (meta.tags ?? []).map((t) => `#${t.replace(/^#/, "")}`);
  return [meta.description ?? meta.title, ...tags].join(" ").slice(0, max);
}
