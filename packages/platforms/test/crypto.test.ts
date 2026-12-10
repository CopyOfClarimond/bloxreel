import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken, parseKey } from "../src/crypto";

const k1 = randomBytes(32);
const k2 = randomBytes(32);

describe("crypto", () => {
  it("round trips", () => {
    const blob = encryptToken("secret-token", { keys: { 1: k1 }, current: 1 });
    expect(blob).toMatch(/^v1\.[\w-]+\.[\w-]*\.[\w-]+$/);
    expect(decryptToken(blob, { 1: k1 })).toBe("secret-token");
  });

  it("uses a fresh IV each time", () => {
    const r = { keys: { 1: k1 }, current: 1 };
    expect(encryptToken("x", r)).not.toBe(encryptToken("x", r));
  });

  it.each([1, 2, 3])("detects tampering in part %i", (i) => {
    const parts = encryptToken("secret-token", { keys: { 1: k1 }, current: 1 }).split(".");
    const b = Buffer.from(parts[i], "base64url");
    b[0] ^= 1;
    parts[i] = b.toString("base64url");
    expect(() => decryptToken(parts.join("."), { 1: k1 })).toThrow();
  });

  it("rejects tampered or unknown version", () => {
    const blob = encryptToken("t", { keys: { 1: k1 }, current: 1 });
    expect(() => decryptToken(blob.replace("v1", "v2"), { 1: k1 })).toThrow(/unknown/);
    expect(() => decryptToken(blob.replace("v1", "v2"), { 1: k1, 2: k1 })).toThrow();
    expect(() => decryptToken("garbage", { 1: k1 })).toThrow();
  });

  it("fails with the wrong key", () => {
    const blob = encryptToken("t", { keys: { 1: k1 }, current: 1 });
    expect(() => decryptToken(blob, { 1: k2 })).toThrow();
  });

  it("rotates: old blobs still decrypt, new ones use current", () => {
    const old = encryptToken("a", { keys: { 1: k1 }, current: 1 });
    const keys = { 1: k1, 2: k2 };
    const fresh = encryptToken("b", { keys, current: 2 });
    expect(fresh.startsWith("v2.")).toBe(true);
    expect(decryptToken(old, keys)).toBe("a");
    expect(decryptToken(fresh, keys)).toBe("b");
  });

  it("parseKey validates length", () => {
    expect(parseKey(k1.toString("base64")).equals(k1)).toBe(true);
    expect(() => parseKey(randomBytes(16).toString("base64"))).toThrow();
  });
});
