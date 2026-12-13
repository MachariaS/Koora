import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { customKeyFor, datasetKeyFor, prisma, sensitiveCategoryOf, type DatasetDraft, type DatasetTarget } from '@koora/db';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { datasetImportSchema, parseBody } from '@/lib/validation';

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
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;
  const [user, importRun] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId: userId }, select: { organisationId: true } }),
    prisma.importRun.findUnique({
      where: { id: importRunId },
      include: { dataSource: { select: { id: true, organisationId: true } } },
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
  const body = parsed.data;

  const meta = (importRun.metadata ?? {}) as Metadata;
  const fileColumns = new Set(meta.columns ?? []);
  const draftKeys = new Map((meta.datasetDraft?.columns ?? []).map((c) => [c.sourceField, c.key]));

  const chosen = body.columns.filter((c) => c.include);
  if (chosen.length === 0) return NextResponse.json({ error: 'Choose at least one column.' }, { status: 422 });
  const used = new Set<string>();
  const columns: DatasetTarget['columns'] = [];
  for (const c of chosen) {
    if (!fileColumns.has(c.sourceField)) {
      return NextResponse.json({ error: `"${c.sourceField}" is not a column of this file.` }, { status: 422 });
    }
    // Build principle 9: health, religion and biometric data are never imported.
    const sensitive = sensitiveCategoryOf(c.sourceField, c.label);
    if (sensitive) {
      return NextResponse.json({ error: `"${c.sourceField}" looks like ${sensitive} data, which Koora does not store.` }, { status: 422 });
    }
    let key = draftKeys.get(c.sourceField) ?? customKeyFor(c.sourceField);
    for (let n = 2; used.has(key); n += 1) key = `${key.slice(0, 44)}_${n}`;
    used.add(key);
    columns.push({ sourceField: c.sourceField, key, label: c.label, type: c.type });
  }

  const time = body.timeColumn ? columns.find((c) => c.sourceField === body.timeColumn) : undefined;
  if (body.timeColumn && time?.type !== 'date') {
    return NextResponse.json({ error: 'The time column must be one of the chosen columns, with type Date.' }, { status: 422 });
  }

  let dataset;
  if (body.datasetId) {
    // Rows are added to a dataset of this organisation only; its settings stay as they are.
    dataset = await prisma.dataset.findFirst({ where: { id: body.datasetId, organisationId } });
    if (!dataset) return NextResponse.json({ error: 'Dataset not found.' }, { status: 404 });
  } else {
    const base = datasetKeyFor(body.name);
    const taken = new Set(
      (await prisma.dataset.findMany({ where: { organisationId, key: { startsWith: base } }, select: { key: true } })).map((d) => d.key),
    );
    let key: string = base;
    for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 40)}_${n}`;
    dataset = await prisma.dataset.create({
      data: {
        organisationId,
        key,
        name: body.name,
        description: body.description || null,
        timeColumn: time?.key ?? null,
        grain: body.grain,
      },
    });
  }

  const target: DatasetTarget = { datasetId: dataset.id, columns };
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { metadata: JSON.parse(JSON.stringify({ ...meta, datasetTarget: target })) },
  });
  await prisma.dataSource.update({ where: { id: importRun.dataSource.id }, data: { name: `${dataset.name} (upload)` } });

  await getImportQueue().add('process-import', { importRunId }, IMPORT_JOB_OPTIONS);
  return NextResponse.json({ ok: true, datasetId: dataset.id, key: dataset.key });
}
