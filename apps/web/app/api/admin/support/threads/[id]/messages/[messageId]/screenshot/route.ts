import { NextResponse } from 'next/server';
import { consoleScreenshotKey } from '@koora/agent';
import { readImportFile } from '@koora/storage';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { screenshotMime } from '@/lib/support';

/** A screenshot the customer attached (O7). Opening it is logged. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id, messageId } = await params;
  try {
    const key = await consoleScreenshotKey(staff, id, messageId);
    const data = await readImportFile(key);
    return new NextResponse(new Uint8Array(data), {
      headers: { 'Content-Type': screenshotMime(key), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
