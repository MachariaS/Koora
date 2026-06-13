import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { join, extname } from 'path';
import { prisma } from '@talent-analytics/db';
import { getImportQueue } from '@/lib/queues';

const UPLOAD_DIR = '/tmp/koora-imports';
const MAX_BYTES = 50 * 1024 * 1024; // 50 MB
const ALLOWED_EXT = new Set(['.csv', '.xlsx']);

export async function POST(request: NextRequest) {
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
    return NextResponse.json({ error: 'File exceeds the 50 MB limit.' }, { status: 422 });
  }

  // Persist file to disk
  await mkdir(UPLOAD_DIR, { recursive: true });
  const safeName = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const filePath = join(UPLOAD_DIR, safeName);
  await writeFile(filePath, Buffer.from(await file.arrayBuffer()));

  // One DataSource per file upload (different schemas → different sources)
  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId,
      name: file.name,
      kind: 'CSV',
      status: 'PENDING',
    },
  });

  const importRun = await prisma.importRun.create({
    data: {
      dataSourceId: dataSource.id,
      status: 'QUEUED',
      startedAt: new Date(),
      metadata: {
        fileName: file.name,
        fileSize: file.size,
        filePath,
        ext: ext.slice(1), // 'csv' | 'xlsx'
      },
    },
  });

  await getImportQueue().add('parse-import', {
    importRunId: importRun.id,
    filePath,
    organisationId,
  });

  return NextResponse.json({ importRunId: importRun.id });
}
