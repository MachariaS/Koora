import { NextRequest, NextResponse } from 'next/server';
import { unlinkDimensionField } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { dimensionErrorResponse } from '../../errors';

/** Unlinks a field from its dimension; the response carries the link so it can be put back. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const link = await unlinkDimensionField(user.organisationId, id);
    await audit(user, 'dimension.delete', { type: 'dimension', id, label: link.dimension }, { unlinked: link.fieldKey });
    return NextResponse.json({ link });
  } catch (err) {
    return dimensionErrorResponse(err);
  }
}
