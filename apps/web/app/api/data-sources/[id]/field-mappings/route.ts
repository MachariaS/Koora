import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { googleSheetsConnector, airtableConnector } from '@koora/connectors';
import type { ConnectorAdapter } from '@koora/connectors';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { confirmMappingsSchema, parseBody } from '@/lib/validation';
import { MappingError, saveMappingChoices } from '@/lib/mappings';
import { requireManager } from '@/lib/agent/session';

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
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const dataSource = await loadDataSource(dataSourceId, clerkId);
  if (!dataSource) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const parsed = await parseBody(request, confirmMappingsSchema);
  if ('error' in parsed) return parsed.error;
  const { mappings } = parsed.data;

  // Only mappings of this data source are touched.
  try {
    await saveMappingChoices(dataSourceId, mappings);
  } catch (err) {
    if (err instanceof MappingError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }

  await getImportQueue().add('connector-sync', { dataSourceId }, IMPORT_JOB_OPTIONS);

  return NextResponse.json({ ok: true });
}
