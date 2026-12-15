import { NextResponse } from 'next/server';
import { deleteSavedReply } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';

/** Deletes a saved reply; returns it for undo (O7). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  try {
    return NextResponse.json({ deleted: await deleteSavedReply(staff, id) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
