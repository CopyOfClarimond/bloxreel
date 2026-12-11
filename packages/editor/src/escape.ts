const esc = (s: string, re: RegExp) => s.replace(re, (m) => `\\${m}`);

/**
 * Text for a drawtext `text=` option placed unquoted inside a filtergraph.
 * Three layers each eat a backslash level: drawtext expansion (\ and %),
 * option parsing (\ ' :) and filtergraph parsing (\ ' , ; [ ]).
 */
export function escapeDrawtext(text: string): string {
  const flat = text.replace(/[\r\n]+/g, " ");
  const expansion = flat.replace(/\\/g, "\\\\").replace(/%/g, "\\%");
  return esc(esc(expansion, /[\\':]/g), /[\\',;[\]]/g);
}

/** Font/file path for an unquoted option value: forward slashes, escaped drive colon. */
export function escapeFilterPath(p: string): string {
  // Tauri can return \\?\C:\... paths; ffmpeg's filter options can't take that prefix, the plain path works.
  const plain = p.replace(/^\\\\\?\\(?!UNC\\)/, "");
  return esc(esc(plain.replace(/\\/g, "/"), /[\\':]/g), /[\\',;[\]]/g);
}
