import { auth } from '@clerk/nextjs/server';
import { redirect, notFound } from 'next/navigation';
import { prisma, type DatasetDraft } from '@koora/db';
import { DatasetForm } from './DatasetForm';
import { ImportTarget } from './ImportTarget';
import { MappingForm } from './MappingForm';
import { WaitingForReady } from './WaitingForReady';

interface ImportRunMetadata {
  fileName?: string;
  /** Reads a Google Sheets tab rather than a file. */
  sheet?: boolean;
  sampleRows?: Record<string, string | number | boolean | null>[];
  suggestedTarget?: 'people' | 'dataset';
  datasetDraft?: DatasetDraft;
}

export default async function MapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const { id: importRunId } = await params;

  const [user, importRun] = await Promise.all([
    prisma.user.findUnique({
      where: { clerkId: userId },
      select: { organisationId: true },
    }),
    prisma.importRun.findUnique({
      where: { id: importRunId },
      include: {
        dataSource: {
          select: {
            organisationId: true,
            name: true,
            fieldMappings: { orderBy: { sourceField: 'asc' } },
          },
        },
      },
    }),
  ]);

  if (!importRun || importRun.dataSource.organisationId !== user?.organisationId) {
    notFound();
  }

  const meta = (importRun.metadata ?? {}) as ImportRunMetadata;
  const fileName = meta.fileName ?? importRun.dataSource.name;

  if (importRun.status === 'FAILED') {
    return (
      <main className="space-y-6">
        <h2 className="text-2xl font-semibold text-white">Import failed</h2>
        <div className="rounded-2xl border border-red-900 bg-red-950/40 p-6 text-sm text-red-300">
          Column detection failed for <strong>{fileName}</strong>.{' '}
          {meta.sheet
            ? 'Check that the tab still has column headers in row 1 and rows under them, then press Try again on the Data sources page.'
            : 'Please try uploading again.'}
        </div>
      </main>
    );
  }

  if (importRun.status !== 'MAPPED_PENDING') {
    // Worker hasn't finished detecting columns yet — poll until it does
    return (
      <main className="space-y-6">
        <h2 className="text-2xl font-semibold text-white">Detecting columns…</h2>
        <p className="text-neutral-400">
          Analysing <strong>{fileName}</strong>. This usually takes a few seconds.
        </p>
        <WaitingForReady importRunId={importRunId} />
      </main>
    );
  }

  const { fieldMappings } = importRun.dataSource;
  const draft = meta.datasetDraft;
  const datasets = draft
    ? await prisma.dataset.findMany({
        where: { organisationId: importRun.dataSource.organisationId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      })
    : [];
  const sampleRows = ((meta.sampleRows ?? []) as Record<string, string | number | boolean | null>[]).slice(0, 3);

  const mappingForm = (
    <MappingForm
      importRunId={importRunId}
      fieldMappings={fieldMappings.map((fm) => ({
        id: fm.id,
        sourceField: fm.sourceField,
        canonicalField: fm.canonicalField,
        confidence: fm.confidence,
        confirmedByUser: fm.confirmedByUser,
        customLabel: fm.customLabel,
        customType: fm.customType,
        sensitiveCategory: fm.sensitiveCategory,
        sampleValues: sampleRows
          .map((row) => String(row[fm.sourceField] ?? ''))
          .filter(Boolean),
      }))}
    />
  );

  return (
    <main className="space-y-8">
      <section>
        <h2 className="text-2xl font-semibold text-white">Map columns</h2>
        <p className="mt-2 text-neutral-400">
          Review how <strong>{fileName}</strong> will be imported. Adjust anything that looks
          wrong, then run the import.
        </p>
      </section>

      {draft ? (
        <ImportTarget
          suggested={meta.suggestedTarget ?? 'people'}
          people={mappingForm}
          dataset={
            <DatasetForm
              importRunId={importRunId}
              draft={draft}
              datasets={datasets}
              columns={draft.columns.map((c) => ({
                sourceField: c.sourceField,
                label: c.label,
                type: c.type as 'string' | 'number' | 'date' | 'enum',
                sensitiveCategory: c.sensitiveCategory,
                dimension: c.dimension ?? null,
                cleanup: c.sensitiveCategory ? {} : (c.cleanup ?? {}),
                sampleValues: c.sensitiveCategory
                  ? []
                  : sampleRows.map((row) => String(row[c.sourceField] ?? '')).filter(Boolean),
              }))}
            />
          }
        />
      ) : (
        mappingForm
      )}
    </main>
  );
}
