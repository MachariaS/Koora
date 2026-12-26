import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import {
  customKeyFor,
  datasetKeyFor,
  dimensionAcceptsType,
  DIMENSION_LABELS,
  prisma,
  sensitiveCategoryOf,
  type ColumnCleanup,
  type DatasetDraft,
  type DatasetTarget,
  type Dimension,
} from '@koora/db';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { datasetImportSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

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
  const body = parsed.data;

  const meta = (importRun.metadata ?? {}) as Metadata;
  const fileColumns = new Set(meta.columns ?? []);
  const draftKeys = new Map((meta.datasetDraft?.columns ?? []).map((c) => [c.sourceField, c.key]));

  const chosen = body.columns.filter((c) => c.include);
  if (chosen.length === 0) return NextResponse.json({ error: 'Choose at least one column.' }, { status: 422 });
  const used = new Set<string>();
  const columns: DatasetTarget['columns'] = [];
  const dimensions = new Map<Dimension, string>();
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
    const cleanup: ColumnCleanup = {
      ...(c.cleanup?.blanks ? { blanks: true } : {}),
      ...(c.cleanup?.numbers && c.type === 'number' ? { numbers: true } : {}),
      ...(c.cleanup?.merge && (c.type === 'enum' || c.type === 'string') ? { merge: true } : {}),
    };
    columns.push({ sourceField: c.sourceField, key, label: c.label, type: c.type, ...(Object.keys(cleanup).length ? { cleanup } : {}) });
    // Shared dimensions (F3.3): one column per dimension, of a type that fits it.
    if (c.dimension) {
      const name = DIMENSION_LABELS[c.dimension].toLowerCase();
      if (!dimensionAcceptsType(c.dimension, c.type)) {
        return NextResponse.json(
          { error: c.dimension === 'month' ? `Only a Date column can be the month.` : `Only a Text or Choice column can be the ${name}.` },
          { status: 422 },
        );
      }
      if (dimensions.has(c.dimension)) return NextResponse.json({ error: `Choose one column as the ${name}.` }, { status: 422 });
      dimensions.set(c.dimension, key);
    }
  }

  const time = body.timeColumn ? columns.find((c) => c.sourceField === body.timeColumn) : undefined;
  if (body.timeColumn && time?.type !== 'date') {
    return NextResponse.json({ error: 'The time column must be one of the chosen columns, with type Date.' }, { status: 422 });
  }

  // Links (D3.4): only ones this file was matched on, and only for a new dataset.
  const links: NonNullable<DatasetTarget['links']> = [];
  for (const l of body.datasetId ? [] : (body.links ?? [])) {
    if (!meta.datasetDraft?.links?.some((d) => d.sourceField === l.sourceField && d.fieldKey === l.fieldKey)) {
      return NextResponse.json({ error: 'That link was not suggested for this file.' }, { status: 422 });
    }
    const column = columns.find((c) => c.sourceField === l.sourceField);
    if (column && column.type !== 'date') links.push({ key: column.key, fieldKey: l.fieldKey });
  }

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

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

  if (dimensions.size > 0) {
    // On an existing dataset, a dimension it already has keeps its column.
    const prefix = `${dataset.key}.attr.`;
    const linked = new Set(
      (await prisma.dimensionLink.findMany({ where: { organisationId, fieldKey: { startsWith: prefix } }, select: { dimension: true } })).map(
        (l) => l.dimension,
      ),
    );
    const data = [...dimensions]
      .filter(([dimension]) => !linked.has(dimension))
      .map(([dimension, key]) => ({ organisationId, dimension, fieldKey: `${prefix}${key}` }));
    if (data.length) await prisma.dimensionLink.createMany({ data, skipDuplicates: true });
  }

  const target: DatasetTarget = {
    datasetId: dataset.id,
    columns,
    ...(body.rowCleanup ? { rowCleanup: body.rowCleanup } : {}),
    ...(links.length ? { links, confirmedByUserId: user.id } : {}),
  };
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { metadata: JSON.parse(JSON.stringify({ ...meta, datasetTarget: target })) },
  });
  await prisma.dataSource.update({ where: { id: importRun.dataSource.id }, data: { name: `${dataset.name} (${{ GOOGLE_SHEETS: 'Google Sheets', AIRTABLE: 'Airtable', REST_API: 'API', PUSH_API: 'push' }[importRun.dataSource.kind as string] ?? 'upload'})` } });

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
