import { NextResponse } from 'next/server';
import { SUPPORT_DATA_KINDS, openSupportData, type SupportDataKind } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';

/**
 * An organisation's employees, dashboards or imported files, for Koora
 * Support (O6). Refused, and logged, without a live grant.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id, kind } = await params;
  if (!(kind in SUPPORT_DATA_KINDS)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  try {
    return NextResponse.json(await openSupportData(staff, id, kind as SupportDataKind));
  } catch (err) {
    return adminErrorResponse(err);
  }
}
