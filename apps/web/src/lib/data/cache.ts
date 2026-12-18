/** Dashboard copy for a fast first paint, one key per user so nobody sees another account's data. */
const CACHE = "bx-dash-v2";
export const cacheKey = (userId: string) => `${CACHE}:${userId}`;

/** On sign-out, and before any copy is saved. */
export function clearDashCache() {
  for (const k of Object.keys(localStorage)) if (k.startsWith("bx-dash-")) localStorage.removeItem(k);
}
