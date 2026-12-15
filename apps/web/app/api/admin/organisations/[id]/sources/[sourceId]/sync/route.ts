import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { authoriseSupportSync } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { IMPORT_JOB_OPTIONS, getImportQueue } from '@/lib/queues';

/** Starts a sync for an organisation under a set-up grant (O6). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string; sourceId: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id, sourceId } = await params;
  try {
    const source = await authoriseSupportSync(staff, id, sourceId);
    // As in the app: a spreadsheet source with no mappings detects its columns first.
    let jobName = 'connector-sync';
    if (source.kind === 'GOOGLE_SHEETS' || source.kind === 'AIRTABLE') {
      if ((await prisma.fieldMapping.count({ where: { dataSourceId: sourceId } })) === 0) jobName = 'detect-columns';
    }
    const job = await getImportQueue().add(jobName, { dataSourceId: sourceId }, IMPORT_JOB_OPTIONS);
    return NextResponse.json({ jobId: job.id, jobName });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
