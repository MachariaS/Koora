import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { HIRING_FIELDS, missingHiringFields, prisma, type HiringTarget } from '@koora/db';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { hiringImportSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { SOURCE_NAMES } from '@/lib/datasetImport';
import { savePlan } from '@/lib/workbooks';

const KIND_NAMES = { jobs: 'Jobs', applications: 'Applications', offers: 'Offers' } as const;

/**
 * Imports a parsed file, tab or table as jobs, applications or offers (K3).
 * Saves the kind and the column of each field on the import run, where every
 * later sync of the source reads them, and queues the import.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;
  const [user, importRun] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId: userId }, select: { organisationId: true } }),
    prisma.importRun.findUnique({
      where: { id: importRunId },
      include: { dataSource: { select: { id: true, organisationId: true, kind: true, name: true } } },
    }),
  ]);
  if (!importRun || !user?.organisationId || importRun.dataSource.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (importRun.status !== 'MAPPED_PENDING') {
    return NextResponse.json({ error: 'This import has already started.' }, { status: 409 });
  }

  const parsed = await parseBody(request, hiringImportSchema);
  if ('error' in parsed) return parsed.error;
  const { kind } = parsed.data;

  const meta = (importRun.metadata ?? {}) as { columns?: string[]; [key: string]: unknown };
  const headers = meta.columns ?? [];
  const fields = new Set(HIRING_FIELDS[kind].map((f) => f.key));
  const columns: Record<string, string> = {};
  const used = new Set<string>();
  for (const [key, column] of Object.entries(parsed.data.columns)) {
    if (!fields.has(key)) return NextResponse.json({ error: `"${key}" is not a field of ${KIND_NAMES[kind].toLowerCase()}.` }, { status: 422 });
    if (!headers.includes(column)) return NextResponse.json({ error: `"${column}" is not a column of this file.` }, { status: 422 });
    if (used.has(column)) return NextResponse.json({ error: `"${column}" is chosen for two fields.` }, { status: 422 });
    used.add(column);
    columns[key] = column;
  }
  const target: HiringTarget = { kind, columns };
  const missing = missingHiringFields(target, headers);
  if (missing.length > 0) {
    return NextResponse.json({ error: `Choose a column for ${missing.map((f) => f.label).join(', ')}.` }, { status: 422 });
  }

  // A tab of a workbook can be set up now and imported with the others (F4).
  if (parsed.data.later) return savePlan(importRun, { as: kind, columns });

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const name = importRun.dataSource.name;
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { metadata: JSON.parse(JSON.stringify({ ...meta, hiringTarget: target })) },
  });
  await prisma.dataSource.update({
    where: { id: importRun.dataSource.id },
    data: { name: `${KIND_NAMES[kind]} (${SOURCE_NAMES[importRun.dataSource.kind as string] ?? 'upload'})` },
  });

  const job = await addImportJob('process-import', { importRunId }).catch(queueFailure);
  if (job instanceof NextResponse) {
    // The queue went away after the check: undo what this request saved, so a retry starts clean.
    await prisma.importRun.update({ where: { id: importRunId }, data: { metadata: JSON.parse(JSON.stringify(meta)) } });
    await prisma.dataSource.update({ where: { id: importRun.dataSource.id }, data: { name } });
    return job;
  }
  await audit(manager, 'import.confirm', { type: 'import', id: importRunId, label: KIND_NAMES[kind] }, { as: kind, columns: Object.keys(columns).length });
  return NextResponse.json({ ok: true });
}
