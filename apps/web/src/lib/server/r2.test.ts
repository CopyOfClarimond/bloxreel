/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = {};
const made: any[] = [];
let sendError: Error | null = null;
const sent: { name: string; input: any }[] = [];
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: async (_c: unknown, cmd: { input: { PartNumber: number; ContentLength?: number } }, o: { expiresIn: number }) => `https://signed/${cmd.input.PartNumber}?ttl=${o.expiresIn}&len=${cmd.input.ContentLength}`,
}));
vi.mock("@aws-sdk/client-s3", () => {
  const cmd = (name: string) => class { input: any; constructor(i: any) { this.input = i; (this as any).name = name; } };
  return {
    S3Client: class { constructor(public cfg: any) { made.push(cfg); } async send(c: { name: string; input: any }) { sent.push(c); if (sendError) throw sendError; return c.name === "CreateMultipartUploadCommand" ? { UploadId: "UP1" } : { ContentLength: 1234 }; } },
    CreateMultipartUploadCommand: cmd("CreateMultipartUploadCommand"),
    CompleteMultipartUploadCommand: cmd("CompleteMultipartUploadCommand"),
    AbortMultipartUploadCommand: cmd("AbortMultipartUploadCommand"),
    DeleteObjectCommand: cmd("DeleteObjectCommand"),
    DeleteObjectsCommand: cmd("DeleteObjectsCommand"),
    ListObjectsV2Command: cmd("ListObjectsV2Command"),
    HeadObjectCommand: cmd("HeadObjectCommand"),
    UploadPartCommand: cmd("UploadPartCommand"),
  };
});
import { abortMultipart, completeMultipart, headSize, r2Configured, startMultipart } from "./r2";

const configure = () => Object.assign(env, { R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" });
beforeEach(() => {
  made.length = 0;
  for (const k of Object.keys(env)) delete env[k];
  sent.length = 0;
  sendError = null;
});

describe("r2 without keys", () => {
  it("is not configured, returns inert demo values, never calls S3", async () => {
    expect(r2Configured()).toBe(false);
    const r = await startMultipart("u/x.mp4", { partSize: 10, count: 2 }, 15);
    expect(r.uploadId).toBe("demo-upload");
    expect(r.urls).toHaveLength(2);
    expect(await headSize("k")).toBeNull();
    await completeMultipart("k", "id", []);
    await abortMultipart("k", "id");
    expect(sent).toHaveLength(0);
  });
});

describe("r2 with keys", () => {
  it("startMultipart pins video/mp4, signs one 15-minute URL per part", async () => {
    configure();
    const r = await startMultipart("u/x.mp4", { partSize: 10, count: 3 }, 25);
    expect(sent[0].input).toMatchObject({ Bucket: "b", Key: "u/x.mp4", ContentType: "video/mp4" });
    expect(r.uploadId).toBe("UP1");
    expect(r.urls.map((u) => u.partNumber)).toEqual([1, 2, 3]);
    expect(r.urls[0].url).toContain("ttl=900");
    expect(r.urls.map((u) => /len=(\w+)/.exec(u.url)![1])).toEqual(["10", "10", "5"]); // the size is signed: a URL is not good for 5 GB
  });
  it("completeMultipart sorts parts by number", async () => {
    configure();
    await completeMultipart("k", "UP1", [{ partNumber: 2, etag: "b" }, { partNumber: 1, etag: "a" }]);
    expect(sent[0].input.MultipartUpload.Parts).toEqual([{ PartNumber: 1, ETag: "a" }, { PartNumber: 2, ETag: "b" }]);
  });
  it("completeMultipart treats NoSuchUpload as already done, rethrows the rest", async () => {
    configure();
    sendError = Object.assign(new Error("gone"), { name: "NoSuchUpload" });
    await expect(completeMultipart("k", "UP1", [])).resolves.toBeUndefined();
    sendError = new Error("boom");
    await expect(completeMultipart("k", "UP1", [])).rejects.toThrow("boom");
  });
  it("headSize returns the real size, abort sends the upload id", async () => {
    configure();
    expect(await headSize("k")).toBe(1234);
    await abortMultipart("k", "UP1");
    expect(sent.at(-1)!.input).toMatchObject({ Key: "k", UploadId: "UP1" });
  });
});

describe("storage endpoint override (Supabase S3)", () => {
  it("is configured without R2_ACCOUNT_ID and builds a path-style client", async () => {
    Object.assign(env, { R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "videos", STORAGE_S3_ENDPOINT: "https://x.storage.supabase.co/storage/v1/s3", STORAGE_S3_REGION: "eu-west-1" });
    vi.resetModules(); // client is cached per module
    const m = await import("./r2");
    expect(m.r2Configured()).toBe(true);
    await m.headSize("k");
    const c = made[0];
    expect(c).toMatchObject({ endpoint: "https://x.storage.supabase.co/storage/v1/s3", region: "eu-west-1", forcePathStyle: true });
  });
  it("deletePrefix refuses a bare prefix", async () => {
    Object.assign(env, { R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b", STORAGE_S3_ENDPOINT: "https://e" });
    vi.resetModules();
    await expect((await import("./r2")).deletePrefix("a")).rejects.toThrow();
  });
});
