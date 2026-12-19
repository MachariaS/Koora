import { NextRequest, NextResponse } from 'next/server';
import { removeDatasetLink, restoreDatasetLink } from '@koora/analytics';
import { datasetLinkRestoreSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { datasetLinkErrorResponse } from '../errors';

type Params = { params: Promise<{ id: string }> };

/** Puts a removed link back. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, datasetLinkRestoreSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const link = await restoreDatasetLink(user.organisationId, id);
    await audit(user, 'dataset_link.update', { type: 'dataset_link', id }, { restored: true, from: link.fromField, to: link.toField });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return datasetLinkErrorResponse(err);
  }
}

/** Takes a link out of use; PATCH with { restore: true } puts it back. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const link = await removeDatasetLink(user.organisationId, id);
    await audit(user, 'dataset_link.delete', { type: 'dataset_link', id }, { from: link.fromField, to: link.toField });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return datasetLinkErrorResponse(err);
  }
}
