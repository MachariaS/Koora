import { NextRequest, NextResponse } from 'next/server';
import { setThreadStatus, threadStatusSchema } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

/** Changes a help thread's status (O7); returns the previous one for undo. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, threadStatusSchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json(await setThreadStatus(staff, id, parsed.data.status));
  } catch (err) {
    return adminErrorResponse(err);
  }
}
