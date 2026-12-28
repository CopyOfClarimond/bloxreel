import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { serverEnv } from "@/lib/env";

const PART_URL_TTL_S = 15 * 60;
const WATCH_URL_TTL_S = 15 * 60;

// verify: Supabase Storage S3 docs list CreateMultipartUpload/UploadPart/Complete/Abort/Head/Delete/DeleteObjects/ListObjectsV2 and
// SigV4 presigned URLs as supported, but say nothing about CORS on object requests or ETag exposure. With the Supabase endpoint,
// browser PUTs to presigned part URLs must be tested once: if the browser cannot read the ETag header, uploads fail at "complete".
function cfg() {
  const e = serverEnv();
  if (!e.R2_ACCESS_KEY_ID || !e.R2_SECRET_ACCESS_KEY || !e.R2_BUCKET) return null;
  const endpoint = e.STORAGE_S3_ENDPOINT ?? (e.R2_ACCOUNT_ID ? `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : null);
  if (!endpoint) return null;
  return { bucket: e.R2_BUCKET, endpoint, override: !!e.STORAGE_S3_ENDPOINT, region: e.STORAGE_S3_REGION ?? "auto", id: e.R2_ACCESS_KEY_ID, secret: e.R2_SECRET_ACCESS_KEY };
}

let client: S3Client | null = null;
function s3() {
  const c = cfg();
  if (!c) return null;
  client ??= new S3Client({
    region: c.region,
    endpoint: c.endpoint,
    forcePathStyle: c.override,
    credentials: { accessKeyId: c.id, secretAccessKey: c.secret },
  });
  return { s3: client, bucket: c.bucket };
}

export const r2Configured = () => !!cfg();

export async function startMultipart(key: string, { partSize, count: partCount }: { partSize: number; count: number }, bytes: number) {
  const r = s3();
  if (!r) {
    return {
      uploadId: "demo-upload",
      urls: Array.from({ length: partCount }, (_, i) => ({ partNumber: i + 1, url: `https://r2.demo.invalid/${key}?partNumber=${i + 1}` })),
    };
  }
  const { UploadId } = await r.s3.send(new CreateMultipartUploadCommand({ Bucket: r.bucket, Key: key, ContentType: "video/mp4" }));
  if (!UploadId) throw new Error("R2 gave no upload id");
  const urls = await Promise.all(
    Array.from({ length: partCount }, async (_, i) => ({
      partNumber: i + 1,
      // The signed length makes R2 refuse any other size; without it one URL takes up to 5 GB.
      // Not with the override endpoint: Supabase has its own file size limit (dashboard), and its handling of a signed length is untested.
      url: await getSignedUrl(r.s3, new UploadPartCommand({
        Bucket: r.bucket, Key: key, UploadId, PartNumber: i + 1,
        ...(serverEnv().STORAGE_S3_ENDPOINT ? {} : { ContentLength: Math.min(partSize, bytes - i * partSize) }),
      }), { expiresIn: PART_URL_TTL_S }),
    })),
  );
  return { uploadId: UploadId, urls };
}

export async function completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
  const r = s3();
  if (!r) return;
  try {
    await r.s3.send(
      new CompleteMultipartUploadCommand({
        Bucket: r.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })).sort((a, b) => a.PartNumber - b.PartNumber) },
      }),
    );
  } catch (e) {
    // Already completed by an earlier try whose answer got lost; headSize right after proves the file is there.
    if ((e as Error)?.name !== "NoSuchUpload") throw e;
  }
}

export async function putObject(key: string, body: Buffer, contentType: string) {
  const r = s3();
  if (!r) throw new Error("storage is not configured");
  await r.s3.send(new PutObjectCommand({ Bucket: r.bucket, Key: key, Body: body, ContentType: contentType }));
}

export async function getObject(key: string, maxBytes: number): Promise<Buffer> {
  const r = s3();
  if (!r) throw new Error("storage is not configured");
  const o = await r.s3.send(new GetObjectCommand({ Bucket: r.bucket, Key: key }));
  if (!o.Body || (o.ContentLength ?? 0) > maxBytes) throw new Error("stored file is empty or too big");
  return Buffer.from(await o.Body.transformToByteArray());
}

export async function headSize(key: string): Promise<number | null> {
  const r = s3();
  if (!r) return null;
  const h = await r.s3.send(new HeadObjectCommand({ Bucket: r.bucket, Key: key }));
  return h.ContentLength ?? null;
}

/** Short-lived watch link (with a file name: download link); null when storage is not configured. Pick the key with watchKey() so a free video never leaks its master. */
export async function signedGetUrl(key: string, downloadAs?: string): Promise<string | null> {
  const r = s3();
  return r ? getSignedUrl(r.s3, new GetObjectCommand({ Bucket: r.bucket, Key: key, ...(downloadAs ? { ResponseContentDisposition: `attachment; filename="${downloadAs}"` } : {}) }), { expiresIn: WATCH_URL_TTL_S }) : null;
}

export async function abortMultipart(key: string, uploadId: string) {
  const r = s3();
  if (r) await r.s3.send(new AbortMultipartUploadCommand({ Bucket: r.bucket, Key: key, UploadId: uploadId }));
}

export async function deleteObject(key: string) {
  const r = s3();
  if (r) await r.s3.send(new DeleteObjectCommand({ Bucket: r.bucket, Key: key }));
}

export async function deletePrefix(prefix: string) {
  const r = s3();
  if (!r) return;
  if (!prefix.endsWith("/") || prefix.length < 4) throw new Error("deletePrefix needs a specific folder prefix"); // never wipe the bucket by mistake
  let token: string | undefined;
  do {
    const l = await r.s3.send(new ListObjectsV2Command({ Bucket: r.bucket, Prefix: prefix, ContinuationToken: token }));
    const keys = (l.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (keys.length) await r.s3.send(new DeleteObjectsCommand({ Bucket: r.bucket, Delete: { Objects: keys } }));
    token = l.IsTruncated ? l.NextContinuationToken : undefined;
  } while (token);
}
