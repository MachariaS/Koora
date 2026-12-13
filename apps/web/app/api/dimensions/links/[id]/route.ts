import { NextRequest, NextResponse } from 'next/server';
import { unlinkDimensionField } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { dimensionErrorResponse } from '../../errors';

/** Unlinks a field from its dimension; the response carries the link so it can be put back. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    return NextResponse.json({ link: await unlinkDimensionField(user.organisationId, id) });
  } catch (err) {
    return dimensionErrorResponse(err);
  }
}
