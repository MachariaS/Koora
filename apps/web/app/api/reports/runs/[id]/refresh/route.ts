import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { refreshReportDraft } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Works a draft's figures out again from today's data and redrafts its commentary. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, z.object({ revision: z.number().int().min(1) }));
  if ('error' in parsed) return parsed.error;
  try {
    const run = await refreshReportDraft(user.organisationId, (await params).id, parsed.data.revision);
    await audit(user, 'report.edit', { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` }, { refreshed: true });
    return NextResponse.json({ run });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
