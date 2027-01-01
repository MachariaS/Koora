import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma, type DatasetDraft, type DatasetTarget } from '@koora/db';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { datasetImportSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { checkDatasetChoice, createDatasetTarget, SOURCE_NAMES } from '@/lib/datasetImport';
import { savePlan } from '@/lib/workbooks';

interface Metadata {
  columns?: string[];
  datasetDraft?: DatasetDraft;
  datasetTarget?: DatasetTarget;
  [key: string]: unknown;
}

/**
 * Imports a parsed file as a custom dataset (F3.2) instead of people records.
 * Creates the dataset, or adds the rows to one the organisation already has,
 * saves the chosen columns on the import run and queues the import.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;
  const [user, importRun] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId: userId }, select: { id: true, organisationId: true } }),
    prisma.importRun.findUnique({
      where: { id: importRunId },
      include: { dataSource: { select: { id: true, organisationId: true, kind: true } } },
    }),
  ]);
  if (!importRun || !user?.organisationId || importRun.dataSource.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const organisationId = user.organisationId;
  if (importRun.status !== 'MAPPED_PENDING') {
    return NextResponse.json({ error: 'This import has already started.' }, { status: 409 });
  }

  const parsed = await parseBody(request, datasetImportSchema);
  if ('error' in parsed) return parsed.error;
  const { later, ...body } = parsed.data;

  const meta = (importRun.metadata ?? {}) as Metadata;
  const checked = checkDatasetChoice(meta, body);
  if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 422 });
  const { columns, links } = checked;
  // A tab of a workbook can be set up now and imported with the others (F4).
  if (later) return savePlan(importRun, { as: 'dataset', dataset: body });

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const made = await createDatasetTarget(prisma, { organisationId, userId: user.id, body, checked });
  if (!made) return NextResponse.json({ error: 'Dataset not found.' }, { status: 404 });
  const { dataset, target } = made;
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { metadata: JSON.parse(JSON.stringify({ ...meta, datasetTarget: target })) },
  });
  await prisma.dataSource.update({ where: { id: importRun.dataSource.id }, data: { name: `${dataset.name} (${SOURCE_NAMES[importRun.dataSource.kind as string] ?? 'upload'})` } });

  const job = await addImportJob('process-import', { importRunId }).catch(queueFailure);
  if (job instanceof NextResponse) {
    // The queue went away after the check: undo what this request saved, so a retry starts clean.
    await prisma.importRun.update({ where: { id: importRunId }, data: { metadata: JSON.parse(JSON.stringify(meta)) } });
    if (!body.datasetId) {
      await prisma.dimensionLink.deleteMany({ where: { organisationId, fieldKey: { startsWith: `${dataset.key}.attr.` } } });
      await prisma.dataset.delete({ where: { id: dataset.id } });
    }
    return job;
  }
  await audit(manager, 'import.confirm', { type: 'import', id: importRunId, label: dataset.name }, {
    as: 'dataset',
    columns: columns.length,
    ...(links.length ? { links: links.length } : {}),
  });
  return NextResponse.json({ ok: true, datasetId: dataset.id, key: dataset.key });
}
