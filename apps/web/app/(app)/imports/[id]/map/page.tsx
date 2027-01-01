import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { HIRING_FIELDS, HIRING_KINDS, prisma, sensitiveCategoryOf, suggestHiringColumns, suggestHiringKind, tabKindOf, type DatasetDraft, type TabPlan } from '@koora/db';
import { restartProblem } from '@/lib/imports';
import { BackToImports } from '../BackToImports';
import { FailedImportActions } from '../FailedImportActions';
import { DatasetForm } from './DatasetForm';
import { HiringForm } from './HiringForm';
import { ImportTarget } from './ImportTarget';
import { MappingForm } from './MappingForm';
import { WaitingForReady } from './WaitingForReady';

interface ImportRunMetadata {
  /** Set when the tab was chosen together with others (F4), with what was decided for it so far. */
  workbook?: string;
  plan?: TabPlan;
  fileName?: string;
  /** Reads a Google Sheets tab rather than a file. */
  sheet?: boolean;
  columns?: string[];
  sampleRows?: Record<string, string | number | boolean | null>[];
  suggestedTarget?: 'people' | 'dataset';
  datasetDraft?: DatasetDraft;
  /** The dataset an earlier, failed try of this import made. */
  retryDatasetId?: string;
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
      select: { organisationId: true, role: true },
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
    // A failed column read leaves one message; a failed import leaves one per row.
    const reason = Array.isArray(importRun.errorLog) && typeof importRun.errorLog[0] === 'string' ? importRun.errorLog[0] : null;
    return (
      <main className="space-y-6">
        <BackToImports />
        <h2 className="text-2xl font-semibold text-white">Import failed</h2>
        <div className="rounded-2xl border border-red-900 bg-red-950/40 p-6 text-sm text-red-300">
          <p>
            <strong>{fileName}</strong> could not be imported.{' '}
            {meta.sheet && 'Check that it still has column headers and rows under them.'}
          </p>
          {reason && <p className="mt-2 text-red-400">{reason}</p>}
        </div>
        <FailedImportActions
          importRunId={importRunId}
          isManager={user.role === 'OWNER' || user.role === 'ADMIN'}
          problem={await restartProblem(importRun)}
        />
      </main>
    );
  }

  if (importRun.status !== 'MAPPED_PENDING') {
    // Worker hasn't finished detecting columns yet — poll until it does
    return (
      <main className="space-y-6">
        <BackToImports />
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

  // Jobs, applications or offers (K3): the type and each field's column are
  // suggested from the headers, and the person can change both.
  const headers = meta.columns ?? fieldMappings.map((fm) => fm.sourceField);
  const hiringKind = suggestHiringKind(headers);
  const { workbook, plan } = meta;
  const hiringColumns = headers.map((name) => ({
    name,
    sampleValues: sensitiveCategoryOf(name) ? [] : sampleRows.map((row) => String(row[name] ?? '')).filter(Boolean),
  }));
  const hiringForms = Object.fromEntries(
    HIRING_KINDS.map((kind) => [
      kind,
      <HiringForm
        key={kind}
        importRunId={importRunId}
        workbookId={workbook}
        kind={kind}
        fields={HIRING_FIELDS[kind].map(({ key, label, hint, required }) => ({ key, label, hint, required }))}
        columns={hiringColumns}
        suggested={(plan?.as === kind && plan.columns) || suggestHiringColumns(kind, headers)}
      />,
    ]),
  ) as Record<(typeof HIRING_KINDS)[number], React.ReactNode>;

  const mappingForm = (
    <MappingForm
      importRunId={importRunId}
      workbookId={workbook}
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
        {workbook ? (
          <Link href={`/imports/workbook/${workbook}`} className="block text-xs font-medium text-neutral-500 hover:text-neutral-200">
            ← Back to the whole workbook
          </Link>
        ) : (
          <BackToImports />
        )}
        <h2 className="mt-3 text-2xl font-semibold text-white">Map columns</h2>
        <p className="mt-2 text-neutral-400">
          Review how <strong>{fileName}</strong> will be imported. Adjust anything that looks
          wrong, then run the import.
        </p>
      </section>

      {draft ? (
        <ImportTarget
          suggested={workbook ? tabKindOf(meta) : (hiringKind ?? meta.suggestedTarget ?? 'people')}
          forms={{
          people: mappingForm,
          ...hiringForms,
          dataset: (
            <DatasetForm
              importRunId={importRunId}
              workbookId={workbook}
              saved={plan?.dataset}
              draft={draft}
              datasets={datasets}
              retryDatasetId={datasets.find((d) => d.id === meta.retryDatasetId)?.id}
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
          ),
          }}
        />
      ) : (
        mappingForm
      )}
    </main>
  );
}
