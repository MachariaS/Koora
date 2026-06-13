import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { confirmMappingsSchema, parseBody } from '@/lib/validation';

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

  const parsed = await parseBody(request, confirmMappingsSchema);
  if ('error' in parsed) return parsed.error;
  const { mappings } = parsed.data;

  // Update each FieldMapping with the user's confirmed choice
  await Promise.all(
    mappings.map(({ fieldMappingId, canonicalField }) =>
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
  await getImportQueue().add('process-import', { importRunId }, IMPORT_JOB_OPTIONS);

  return NextResponse.json({ ok: true });
}
