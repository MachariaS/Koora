import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { extname } from 'path';
import { prisma, recordActivation } from '@koora/db';
import { saveImportFile } from '@koora/storage';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { requireManager } from '@/lib/agent/session';

// Vercel rejects request bodies over 4.5 MB before they reach this route, so
// cap below that. Larger files need direct-to-bucket (presigned) uploads.
const MAX_BYTES = 4 * 1024 * 1024; // 4 MB
const ALLOWED_EXT = new Set(['.csv', '.xlsx']);

export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json(
      { error: 'Your account is not linked to an organisation yet.' },
      { status: 400 },
    );
  }
  const { organisationId } = user;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid multipart request.' }, { status: 400 });
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file provided.' }, { status: 400 });
  }

  const ext = extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return NextResponse.json(
      { error: 'Only .csv and .xlsx files are accepted.' },
      { status: 422 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'File exceeds the 4 MB limit.' }, { status: 422 });
  }

  const fileKey = await saveImportFile(file.name, Buffer.from(await file.arrayBuffer()));

  // One DataSource per file upload (different schemas → different sources)
  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId,
      name: file.name,
      kind: 'CSV',
      status: 'PENDING',
    },
  });
  await recordActivation(prisma, organisationId, 'SOURCE_CONNECTED');

  const importRun = await prisma.importRun.create({
    data: {
      dataSourceId: dataSource.id,
      status: 'QUEUED',
      startedAt: new Date(),
      metadata: {
        fileName: file.name,
        fileSize: file.size,
        fileKey,
        ext: ext.slice(1), // 'csv' | 'xlsx'
      },
    },
  });

  await getImportQueue().add(
    'parse-import',
    { importRunId: importRun.id, fileKey, organisationId },
    IMPORT_JOB_OPTIONS,
  );

  return NextResponse.json({ importRunId: importRun.id });
}
