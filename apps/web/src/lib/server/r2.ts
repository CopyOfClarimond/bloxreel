import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { serverEnv } from "@/lib/env";

const PART_URL_TTL_S = 15 * 60;

function cfg() {
  const e = serverEnv();
  if (!e.R2_ACCOUNT_ID || !e.R2_ACCESS_KEY_ID || !e.R2_SECRET_ACCESS_KEY || !e.R2_BUCKET) return null;
  return { bucket: e.R2_BUCKET, account: e.R2_ACCOUNT_ID, id: e.R2_ACCESS_KEY_ID, secret: e.R2_SECRET_ACCESS_KEY };
}

let client: S3Client | null = null;
function s3() {
  const c = cfg();
  if (!c) return null;
  client ??= new S3Client({
    region: "auto",
    endpoint: `https://${c.account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: c.id, secretAccessKey: c.secret },
  });
  return { s3: client, bucket: c.bucket };
}

export const r2Configured = () => !!cfg();

export async function startMultipart(key: string, partCount: number) {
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
      url: await getSignedUrl(r.s3, new UploadPartCommand({ Bucket: r.bucket, Key: key, UploadId, PartNumber: i + 1 }), { expiresIn: PART_URL_TTL_S }),
    })),
  );
  return { uploadId: UploadId, urls };
}

export async function completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
  const r = s3();
  if (!r) return;
  await r.s3.send(
    new CompleteMultipartUploadCommand({
      Bucket: r.bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })).sort((a, b) => a.PartNumber - b.PartNumber) },
    }),
  );
}

export async function headSize(key: string): Promise<number | null> {
  const r = s3();
  if (!r) return null;
  const h = await r.s3.send(new HeadObjectCommand({ Bucket: r.bucket, Key: key }));
  return h.ContentLength ?? null;
}

export async function abortMultipart(key: string, uploadId: string) {
  const r = s3();
  if (r) await r.s3.send(new AbortMultipartUploadCommand({ Bucket: r.bucket, Key: key, UploadId: uploadId }));
}

export async function deleteObject(key: string) {
  const r = s3();
  if (r) await r.s3.send(new DeleteObjectCommand({ Bucket: r.bucket, Key: key }));
}
