const URL_RE = /^(?:https?:\/\/)?(?:www\.)?roblox\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(\d{3,})(?:[/?#]|$)/i;

/** Place id from a roblox.com/games/<id> link or a bare numeric id; null if neither. */
export function parsePlaceId(input: string): string | null {
  const v = input.trim();
  if (/^\d{3,}$/.test(v)) return v;
  return URL_RE.exec(v)?.[1] ?? null;
}
