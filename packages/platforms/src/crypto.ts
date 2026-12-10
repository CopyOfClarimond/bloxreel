import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface KeyRing {
  keys: Record<number, Buffer>;
  current: number;
}

export function parseKey(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length !== 32) throw new Error("token key must be 32 bytes (base64)");
  return key;
}

export function encryptToken(plain: string, ring: KeyRing): string {
  const key = ring.keys[ring.current];
  if (!key || key.length !== 32) throw new Error("current token key missing");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  // Version in AAD so a blob can't be relabelled to another key version.
  c.setAAD(Buffer.from(`v${ring.current}`));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const b = (x: Buffer) => x.toString("base64url");
  return `v${ring.current}.${b(iv)}.${b(ct)}.${b(c.getAuthTag())}`;
}

export function decryptToken(blob: string, keys: Record<number, Buffer>): string {
  const parts = blob.split(".");
  const m = /^v(\d+)$/.exec(parts[0] ?? "");
  if (parts.length !== 4 || !m) throw new Error("invalid token blob");
  const key = keys[Number(m[1])];
  if (!key) throw new Error(`unknown token key version ${m[1]}`);
  const [, iv, ct, tag] = parts.map((p) => Buffer.from(p, "base64url"));
  try {
    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAAD(Buffer.from(parts[0]));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch {
    throw new Error("token decryption failed");
  }
}
