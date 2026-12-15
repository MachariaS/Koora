import { NextRequest, NextResponse } from 'next/server';
import { deleteAdminNote, recordAdminAction } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';

/** Deletes an internal note (O5). Returns its text so the console can put it back. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string; noteId: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id, noteId } = await params;
  try {
    const note = await deleteAdminNote(id, noteId);
    await recordAdminAction(staff, 'note.delete', { organisationId: id, target: { type: 'note', id: noteId } });
    return NextResponse.json({ deleted: { body: note.body } });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

