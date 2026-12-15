import { NextRequest, NextResponse } from 'next/server';
import { featureFlagSchema, setFeatureFlag } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

/** Turns a feature on or off for one organisation (O5). Returns the previous value for undo. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, featureFlagSchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json(await setFeatureFlag(staff.id, id, parsed.data));
  } catch (err) {
    return adminErrorResponse(err);
  }
}
