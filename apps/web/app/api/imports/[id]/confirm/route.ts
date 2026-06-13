import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';
import { getImportQueue } from '@/lib/queues';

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
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;

  const importRun = await prisma.importRun.findUnique({
    where: { id: importRunId },
    include: { dataSource: { select: { organisationId: true } } },
  });
  if (!importRun) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Authorisation: user must belong to the same org
  const user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { organisationId: true },
  });
  if (user?.organisationId !== importRun.dataSource.organisationId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: ConfirmBody;
  try {
    body = (await request.json()) as ConfirmBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!Array.isArray(body.mappings) || body.mappings.length === 0) {
    return NextResponse.json({ error: 'mappings array is required.' }, { status: 422 });
  }

  // Update each FieldMapping with the user's confirmed choice
  await Promise.all(
    body.mappings.map(({ fieldMappingId, canonicalField }) =>
      prisma.fieldMapping.update({
        where: { id: fieldMappingId },
        data: {
          canonicalField: canonicalField ?? '',
          confirmedByUser: true,
        },
      }),
    ),
  );

  // Enqueue the processing job
  await getImportQueue().add('process-import', { importRunId });

  return NextResponse.json({ ok: true });
}
