import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';
import { googleSheetsConnector } from '@talent-analytics/connectors';
import { getImportQueue } from '@/lib/queues';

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

  if (ready && googleSheetsConnector.detectColumns) {
    try {
      const detected = await googleSheetsConnector.detectColumns(dataSource);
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

interface ConfirmMapping {
  fieldMappingId: string;
  canonicalField: string | null; // null = skip
}

interface ConfirmBody {
  mappings: ConfirmMapping[];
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

  let body: ConfirmBody;
  try {
    body = (await request.json()) as ConfirmBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!Array.isArray(body.mappings) || body.mappings.length === 0) {
    return NextResponse.json({ error: 'mappings array is required.' }, { status: 422 });
  }

  // Only allow confirming mappings that belong to this data source
  const owned = await prisma.fieldMapping.findMany({
    where: { dataSourceId, id: { in: body.mappings.map((m) => m.fieldMappingId) } },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((fm) => fm.id));

  await Promise.all(
    body.mappings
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

  await getImportQueue().add('connector-sync', { dataSourceId });

  return NextResponse.json({ ok: true });
}
