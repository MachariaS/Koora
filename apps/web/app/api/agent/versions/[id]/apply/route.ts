import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { canManage, applyVersion, canApplyAtLevel, getAutonomy } from '@koora/agent';
import { parseBody, widgetInstanceSchema } from '@/lib/validation';
import { requireEditor, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const applySchema = z.object({
  /** Items to apply; every pending item when omitted. */
  itemIds: z.array(z.string().min(1)).min(1).max(100).optional(),
  layoutId: z.string().min(1).nullish(),
  widgets: z.array(widgetInstanceSchema).max(60).optional(),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireEditor();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, applySchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const { level } = await getAutonomy(user.organisationId, user.id);
    if (!canApplyAtLevel(level)) {
      return NextResponse.json(
        {
          error: 'Your autonomy level is Suggest, so make these changes yourself.',
        },
        { status: 403 },
      );
    }
    const result = await applyVersion({
      organisationId: user.organisationId,
      userId: user.id,
      versionId: id,
      ...parsed.data,
      canManage: canManage(user.role),
    });
    await audit(user, 'agent.apply', { type: 'dashboard', id: result.layout.id, label: result.layout.name }, {
      request: result.version.prompt.slice(0, 200),
      changes: parsed.data.itemIds?.length ?? 'all',
    });
    return NextResponse.json(result);
  } catch (err) {
    return versionErrorResponse(err);
  }
}
