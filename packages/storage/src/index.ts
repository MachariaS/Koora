import { randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

// ── Import file storage ─────────────────────────────────────────────────────
//
// Uploaded CSV/XLSX files are written by `apps/web` and read back by
// `apps/worker`. In local Docker Compose both run on the same host, so the
// `local` driver (default) sharing `/tmp` works fine. In production the web
// app (Vercel) and worker (Heroku / ECS Fargate) run on separate filesystems,
// so `STORAGE_DRIVER=s3` is required there.
//
// Any S3-compatible store works. For Cloudflare R2 set S3_ENDPOINT to
// https://<account-id>.r2.cloudflarestorage.com and AWS_REGION=auto.

const LOCAL_DIR = '/tmp/koora-imports';

function driver(): 's3' | 'local' {
  return process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local';
}

function bucket(): string {
  const name = process.env.S3_BUCKET_NAME;
  if (!name) throw new Error('S3_BUCKET_NAME is required when STORAGE_DRIVER=s3');
  return name;
}

let s3Client: S3Client | undefined;
function getS3Client(): S3Client {
  const endpoint = process.env.S3_ENDPOINT;
  s3Client ??= new S3Client({
    region: process.env.AWS_REGION ?? 'us-east-1',
    ...(endpoint && { endpoint, forcePathStyle: true }),
  });
  return s3Client;
}

function sanitizeFileName(fileName: string): string {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/** Persists an uploaded import file and returns an opaque key for later retrieval with `readImportFile`. */
export async function saveImportFile(fileName: string, data: Buffer): Promise<string> {
  const key = `${Date.now()}-${randomUUID()}-${sanitizeFileName(fileName)}`;

  if (driver() === 's3') {
    await getS3Client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: data }));
    return key;
  }

  await mkdir(LOCAL_DIR, { recursive: true });
  await writeFile(join(LOCAL_DIR, key), data);
  return key;
}

/** Reads back a file previously saved with `saveImportFile`. */
export async function readImportFile(key: string): Promise<Buffer> {
  if (driver() === 's3') {
    const res = await getS3Client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error(`Empty response body for S3 object ${key}`);
    return Buffer.from(bytes);
  }

  return readFile(join(LOCAL_DIR, key));
}
