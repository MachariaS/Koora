import { NextRequest, NextResponse } from 'next/server';
import { featureFlagSchema, recordAdminAction, setFeatureFlag } from '@koora/agent';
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
    const result = await setFeatureFlag(staff.id, id, parsed.data);
    await recordAdminAction(staff, 'flag.set', {
      organisationId: id,
      target: { type: 'flag', id: parsed.data.key, label: parsed.data.key },
      details: { previous: result.previous, enabled: result.enabled },
    });
    return NextResponse.json(result);
  } catch (err) {
    return adminErrorResponse(err);
  }
}
