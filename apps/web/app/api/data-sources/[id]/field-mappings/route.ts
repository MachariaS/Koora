import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { googleSheetsConnector, airtableConnector } from '@koora/connectors';
import type { ConnectorAdapter } from '@koora/connectors';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { confirmMappingsSchema, parseBody } from '@/lib/validation';

function resolveDetectColumnsConnector(kind: string): ConnectorAdapter | null {
  switch (kind) {
    case 'GOOGLE_SHEETS': return googleSheetsConnector;
    case 'AIRTABLE': return airtableConnector;
    default: return null;
  }
}

async function loadDataSource(dataSourceId: string, clerkId: string) {
  const [user, dataSource] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id: dataSourceId } }),
  ]);

  if (!dataSource || dataSource.organisationId !== user?.organisationId) return null;
  return dataSource;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const dataSource = await loadDataSource(dataSourceId, clerkId);
  if (!dataSource) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const fieldMappings = await prisma.fieldMapping.findMany({
    where: { dataSourceId },
    orderBy: { sourceField: 'asc' },
  });

  const ready = fieldMappings.length > 0;
  let sampleRows: Record<string, string[]> = {};

  const connector = resolveDetectColumnsConnector(dataSource.kind);
  if (ready && connector?.detectColumns) {
    try {
      const detected = await connector.detectColumns(dataSource);
      for (const fm of fieldMappings) {
        sampleRows[fm.sourceField] = detected.sampleRows
          .map((row) => row[fm.sourceField] ?? '')
          .filter(Boolean);
      }
    } catch {
      // Sample values are a nice-to-have — if the live fetch fails, return
      // mappings without samples rather than failing the whole request.
      sampleRows = {};
    }
  }

  return NextResponse.json({ ready, fieldMappings, sampleRows });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const dataSource = await loadDataSource(dataSourceId, clerkId);
  if (!dataSource) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const parsed = await parseBody(request, confirmMappingsSchema);
  if ('error' in parsed) return parsed.error;
  const { mappings } = parsed.data;

  // Only allow confirming mappings that belong to this data source
  const owned = await prisma.fieldMapping.findMany({
    where: { dataSourceId, id: { in: mappings.map((m) => m.fieldMappingId) } },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((fm) => fm.id));

  await Promise.all(
    mappings
      .filter((m) => ownedIds.has(m.fieldMappingId))
      .map(({ fieldMappingId, canonicalField }) =>
        prisma.fieldMapping.update({
          where: { id: fieldMappingId },
          data: {
            canonicalField: canonicalField ?? '',
            confirmedByUser: true,
          },
        }),
      ),
  );

  await getImportQueue().add('connector-sync', { dataSourceId }, IMPORT_JOB_OPTIONS);

  return NextResponse.json({ ok: true });
}
