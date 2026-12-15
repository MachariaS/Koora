import { NextRequest, NextResponse } from 'next/server';
import { announcementSchema, createAnnouncement, recordAdminAction } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

/** Schedules a banner for every organisation, or for one (O5). */
export async function POST(request: NextRequest) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const parsed = await parseBody(request, announcementSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const announcement = await createAnnouncement(staff.id, parsed.data);
    await recordAdminAction(staff, 'announcement.create', {
      organisationId: announcement.organisationId,
      target: { type: 'announcement', id: announcement.id, label: announcement.message.slice(0, 80) },
      details: { startsAt: announcement.startsAt.toISOString(), endsAt: announcement.endsAt.toISOString() },
    });
    return NextResponse.json({ announcement }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
