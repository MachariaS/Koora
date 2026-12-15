import { NextRequest, NextResponse } from 'next/server';
import { createTask, listTasks, taskInputSchema } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireEditor, requireOrgUser, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** The caller's scheduled agent tasks. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({
    tasks: await listTasks(user.organisationId, user.id),
  });
}

export async function POST(request: NextRequest) {
  const user = await requireEditor();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, taskInputSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const task = await createTask({ organisationId: user.organisationId, userId: user.id }, parsed.data);
    await audit(user, 'agent.task_create', { type: 'task', id: task.id, label: task.layoutName }, {
      cadence: task.cadence,
    });
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
