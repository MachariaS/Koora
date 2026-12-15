import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { undoVersion } from '@koora/agent';
import { parseBody, widgetInstanceSchema } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const undoSchema = z.object({
  layoutId: z.string().min(1).nullish(),
  widgets: z.array(widgetInstanceSchema).max(60).optional(),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, undoSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const result = await undoVersion({
      organisationId: user.organisationId,
      userId: user.id,
      versionId: id,
      ...parsed.data,
      canManage: user.role !== 'MEMBER',
    });
    await audit(user, 'agent.undo', { type: 'dashboard', id: result.layout.id, label: result.layout.name }, {
      change: result.version.summary,
    });
    return NextResponse.json(result);
  } catch (err) {
    return versionErrorResponse(err);
  }
}
