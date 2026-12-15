import { NextRequest, NextResponse } from 'next/server';
import { removeDimensionAlias } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { dimensionErrorResponse } from '../../errors';

/** Removes an alias; the response carries it so it can be put back. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const alias = await removeDimensionAlias(user.organisationId, id);
    await audit(user, 'dimension.delete', { type: 'dimension', id, label: alias.dimension }, {
      alias: alias.alias,
      means: alias.canonical,
    });
    return NextResponse.json({ alias });
  } catch (err) {
    return dimensionErrorResponse(err);
  }
}
