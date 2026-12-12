import { NextRequest, NextResponse } from 'next/server';
import { deleteTask, taskUpdateSchema, updateTask } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, taskUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const task = await updateTask({ organisationId: user.organisationId, userId: user.id }, id, parsed.data);
    return NextResponse.json({ task });
  } catch (err) {
    return versionErrorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    await deleteTask({ organisationId: user.organisationId, userId: user.id }, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
