import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setOrgMetricArchived } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { versionErrorResponse, requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const patchSchema = z.object({ archived: z.boolean() });

/** Archives or restores a metric. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, patchSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const metric = await setOrgMetricArchived(user.organisationId, id, parsed.data.archived);
    await audit(user, 'metric.update', { type: 'metric', id, label: metric.name }, {
      change: parsed.data.archived ? 'archived' : 'restored',
    });
    return NextResponse.json({ metric });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
