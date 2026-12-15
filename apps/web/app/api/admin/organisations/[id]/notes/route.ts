import { NextRequest, NextResponse } from 'next/server';
import { addAdminNote, adminNoteSchema, recordAdminAction } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

/** Adds an internal note to an organisation (O5). Staff only; the organisation never sees it. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, adminNoteSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const note = await addAdminNote(staff.id, id, parsed.data);
    await recordAdminAction(staff, 'note.add', { organisationId: id, target: { type: 'note', id: note.id } });
    return NextResponse.json({ note }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
