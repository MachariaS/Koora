import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { approveReportRun, getReportRun, undelivered } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { getImportQueue } from '@/lib/queues';

/**
 * Approves a draft and queues its emails, or queues a failed send again. The
 * worker does the sending.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, z.object({ revision: z.number().int().min(1) }));
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  const { organisationId } = user;
  try {
    let run = (await getReportRun(organisationId, id))?.run;
    if (!run) return NextResponse.json({ error: 'That report no longer exists.' }, { status: 404 });
    const target = { type: 'report', id, label: `${run.title}, ${run.periodLabel}` };
    if (run.status === 'DRAFT') {
      const person = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
      run = await approveReportRun(organisationId, id, parsed.data.revision, person?.name || person?.email || 'An Admin');
      await audit(user, 'report.approve', target, {
        recipients: run.recipients.length,
        external: run.recipients.filter((r) => r.kind === 'external').length,
      });
    } else if (undelivered(run).length === 0) {
      return NextResponse.json({ error: 'This report has already reached everyone.' }, { status: 409 });
    }
    try {
      await getImportQueue().add(
        'report-send',
        { organisationId, runId: id },
        { attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, jobId: `report-send-${id}-${Date.now()}` },
      );
    } catch {
      const lastStatus = 'Not sent: Koora could not start sending. Try again in a minute.';
      await prisma.reportRun.updateMany({ where: { id, organisationId }, data: { lastStatus } });
      return NextResponse.json({ error: lastStatus }, { status: 503 });
    }
    return NextResponse.json({ run }, { status: 202 });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
