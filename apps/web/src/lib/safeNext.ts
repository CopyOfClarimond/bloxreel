/** Where to go after a link or Google sign-in. A cookie, because a query on the callback URL can miss Supabase's redirect allow list. */
export const NEXT_COOKIE = "bx_next";

// Open-redirect guard: only same-origin paths ("/x", never "//x" or "/\x"). URL parsers drop tabs and newlines, so "/<tab>/x" is out too.
export function safeNext(next: string | null | undefined, fallback = "/app"): string {
  return next && /^\/(?![/\\])[^\x00-\x1f]*$/.test(next) ? next : fallback;
}
