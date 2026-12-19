import { NextResponse } from 'next/server';
import { removeValueMeaning } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Removes a meaning. The people who have the value go back to unread. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const removed = await removeValueMeaning(user.organisationId, id);
  if (!removed) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  await audit(user, 'data.value_meaning_remove', { type: 'value', id, label: removed.value }, { field: removed.field, people: removed.people });
  return NextResponse.json(removed);
}
