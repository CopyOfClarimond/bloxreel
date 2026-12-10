import { randomUUID } from "node:crypto";
import { LIMITS } from "@bloxreel/shared";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type UploadKind = "clip" | "final";

export const MIN_PART_BYTES = 5 * 1024 * 1024;
export const MAX_PARTS = 100;

// Parts are uploadPartBytes (10 MB) each except the last; S3 allows a small last part.
export function planParts(sizeBytes: number): { partSize: number; count: number } | null {
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return null;
  const partSize = Math.max(LIMITS.uploadPartBytes, MIN_PART_BYTES);
  const count = Math.ceil(sizeBytes / partSize);
  return count > MAX_PARTS ? null : { partSize, count };
}

// Key is built only from validated ids and the kind enum, never from a client path.
export function uploadKey(userId: string, videoId: string, kind: UploadKind, id: string = randomUUID()): string {
  if (!UUID_RE.test(userId) || !UUID_RE.test(videoId) || !UUID_RE.test(id) || (kind !== "clip" && kind !== "final")) {
    throw new Error("bad upload key input");
  }
  return `u/${userId}/${videoId}/${kind}-${id}.mp4`;
}

const KEY_RE = /^u\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/(clip|final)-([0-9a-f-]{36})\.mp4$/i;

export function parseUploadKey(key: string): { userId: string; videoId: string; kind: UploadKind } | null {
  const m = KEY_RE.exec(key);
  if (!m || !UUID_RE.test(m[1]) || !UUID_RE.test(m[2]) || !UUID_RE.test(m[4])) return null;
  return { userId: m[1], videoId: m[2], kind: m[3] as UploadKind };
}

export const maxBytesFor = (_kind: UploadKind) => LIMITS.maxVideoBytes; // shortcut: one cap for both kinds, per-plan caps need plan data
