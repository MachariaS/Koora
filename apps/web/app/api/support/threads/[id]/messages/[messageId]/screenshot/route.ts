import { NextResponse } from 'next/server';
import { orgScreenshotKey } from '@koora/agent';
import { readImportFile } from '@koora/storage';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { screenshotMime } from '@/lib/support';

/** A screenshot attached to a help thread, for people who can see the thread (O7). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id, messageId } = await params;
  try {
    const key = await orgScreenshotKey(user, id, messageId);
    const data = await readImportFile(key);
    return new NextResponse(new Uint8Array(data), {
      headers: { 'Content-Type': screenshotMime(key), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
