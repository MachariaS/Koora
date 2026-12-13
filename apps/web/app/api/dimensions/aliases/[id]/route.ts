import { NextRequest, NextResponse } from 'next/server';
import { removeDimensionAlias } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { dimensionErrorResponse } from '../../errors';

/** Removes an alias; the response carries it so it can be put back. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    return NextResponse.json({ alias: await removeDimensionAlias(user.organisationId, id) });
  } catch (err) {
    return dimensionErrorResponse(err);
  }
}
