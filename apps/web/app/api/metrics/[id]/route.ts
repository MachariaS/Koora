import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setOrgMetricArchived } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';

const patchSchema = z.object({ archived: z.boolean() });

/** Archives or restores a metric. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, patchSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const metric = await setOrgMetricArchived(user.organisationId, id, parsed.data.archived);
    return NextResponse.json({ metric });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
