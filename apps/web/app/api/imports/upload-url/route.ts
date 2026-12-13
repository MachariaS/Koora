import { NextRequest, NextResponse } from 'next/server';
import { MAX_IMPORT_BYTES, MAX_PROXIED_BYTES, createUploadUrl, directUploadsAvailable, maxImportBytes } from '@koora/storage';
import { requireManager } from '@/lib/agent/session';
import { parseBody, uploadUrlSchema } from '@/lib/validation';

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/**
 * A signed URL to upload an import file straight to the bucket (F3.8), so
 * CSV files up to 50 MB and Excel files up to 10 MB skip Vercel's 4.5 MB body limit. Without a bucket (the
 * local driver) the browser posts to /api/imports/upload instead.
 */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;

  const parsed = await parseBody(request, uploadUrlSchema);
  if ('error' in parsed) return parsed.error;
  const { fileName, size, contentType } = parsed.data;

  if (!directUploadsAvailable()) {
    if (size > MAX_PROXIED_BYTES) {
      return NextResponse.json({ error: `File exceeds the ${mb(MAX_PROXIED_BYTES)} limit.` }, { status: 422 });
    }
    return NextResponse.json({ direct: false });
  }
  const limit = maxImportBytes(fileName);
  if (size > limit) {
    const error =
      limit < MAX_IMPORT_BYTES
        ? `Excel files can be at most ${mb(limit)}. Save it as CSV to import up to ${mb(MAX_IMPORT_BYTES)}.`
        : `File exceeds the ${mb(limit)} limit.`;
    return NextResponse.json({ error }, { status: 422 });
  }

  const { key, url, expiresInSeconds } = await createUploadUrl(user.organisationId, fileName, size, contentType);
  return NextResponse.json({ direct: true, uploadUrl: url, fileKey: key, expiresInSeconds });
}
