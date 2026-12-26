import { NextResponse } from 'next/server';
import { authoriseSupportSync } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { nextSyncJob } from '@/lib/sheetSources';

/** Starts a sync for an organisation under a set-up grant (O6). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string; sourceId: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id, sourceId } = await params;
  try {
    const source = await authoriseSupportSync(staff, id, sourceId);
    if (!(await importQueueReady())) return queueDownResponse();
    const next = await nextSyncJob({ id: sourceId, kind: source.kind, organisationId: id });
    if ('error' in next) return NextResponse.json({ error: next.error }, { status: 409 });
    const job = await addImportJob(next.name, next.data).catch(queueFailure);
    if (job instanceof NextResponse) return job;
    return NextResponse.json({ jobId: job.id, jobName: next.name });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
