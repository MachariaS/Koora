import { randomUUID } from 'crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import {
  S3Client,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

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

// ── Direct uploads (F3.8) ───────────────────────────────────────────────────
//
// Vercel caps request bodies at 4.5 MB, so larger files go from the browser
// straight to the bucket with a short-lived signed PUT. The signature covers
// the declared size and type, so the bucket refuses any other body. Keys sit
// under the organisation's prefix, so finishing an upload can check that the
// file belongs to the caller.

/** Largest import file accepted, uploaded directly or not. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
/**
 * Largest Excel file. The worker reads a whole workbook into memory: a 15 MB
 * .xlsx (120k rows) peaked near 575 MB, over a 512 MB worker, while a 50 MB
 * CSV (330k rows) peaked near 520 MB.
 */
export const MAX_XLSX_BYTES = 10 * 1024 * 1024;

/** The size limit for a file of this name. */
export function maxImportBytes(fileName: string): number {
  return /\.xlsx$/i.test(fileName) ? MAX_XLSX_BYTES : MAX_IMPORT_BYTES;
}
/** Largest file the web app accepts in a request body (Vercel's limit is 4.5 MB). */
export const MAX_PROXIED_BYTES = 4 * 1024 * 1024;
const UPLOAD_URL_SECONDS = 15 * 60;

/** True when files can go straight to the bucket; the local driver has no URL to sign. */
export function directUploadsAvailable(): boolean {
  return driver() === 's3';
}

/** Where an organisation's direct uploads are kept. */
export const uploadPrefix = (organisationId: string) => `uploads/${organisationId}/`;

/** Whether a key was issued to this organisation by `createUploadUrl`. */
export function isOrganisationUploadKey(organisationId: string, key: string): boolean {
  return key.startsWith(uploadPrefix(organisationId)) && !key.includes('..');
}

/** A signed URL the browser PUTs the file to, and the key to finish the import with. */
export async function createUploadUrl(
  organisationId: string,
  fileName: string,
  size: number,
  contentType: string,
): Promise<{ key: string; url: string; expiresInSeconds: number }> {
  const key = `${uploadPrefix(organisationId)}${Date.now()}-${randomUUID()}-${sanitizeFileName(fileName)}`;
  const url = await getSignedUrl(
    getS3Client(),
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentLength: size, ContentType: contentType }),
    { expiresIn: UPLOAD_URL_SECONDS, signableHeaders: new Set(['content-length', 'content-type']) },
  );
  return { key, url, expiresInSeconds: UPLOAD_URL_SECONDS };
}

/** The stored size of an uploaded file, or null when there is none. */
export async function importFileSize(key: string): Promise<number | null> {
  if (driver() === 's3') {
    try {
      const head = await getS3Client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
      return head.ContentLength ?? null;
    } catch {
      return null;
    }
  }
  try {
    return (await readFile(join(LOCAL_DIR, key))).length;
  } catch {
    return null;
  }
}

// ── Deleting files (F3.9) ───────────────────────────────────────────────────

/** Deletes a stored import file. A file that is already gone is not an error. */
export async function deleteImportFile(key: string): Promise<void> {
  if (driver() === 's3') {
    // S3 and R2 answer a delete of a missing key with success.
    await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    return;
  }
  if (key.includes('..')) throw new Error(`Refusing to delete ${key}`);
  await rm(join(LOCAL_DIR, key), { force: true });
}

export interface StoredFile {
  key: string;
  lastModified: Date;
}

/** Every stored file whose key starts with `prefix`. */
export async function listImportFiles(prefix: string): Promise<StoredFile[]> {
  if (driver() === 's3') {
    const files: StoredFile[] = [];
    let token: string | undefined;
    do {
      const page = await getS3Client().send(
        new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }),
      );
      for (const o of page.Contents ?? []) {
        if (o.Key) files.push({ key: o.Key, lastModified: o.LastModified ?? new Date(0) });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return files;
  }

  let names: string[];
  try {
    names = await readdir(LOCAL_DIR, { recursive: true });
  } catch {
    return [];
  }
  const files: StoredFile[] = [];
  for (const name of names) {
    const key = name.split('\\').join('/');
    if (!key.startsWith(prefix)) continue;
    const info = await stat(join(LOCAL_DIR, name));
    if (info.isFile()) files.push({ key, lastModified: info.mtime });
  }
  return files;
}
