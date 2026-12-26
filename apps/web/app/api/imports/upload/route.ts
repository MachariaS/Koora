import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { extname } from 'path';
import { prisma } from '@koora/db';
import { MAX_PROXIED_BYTES, saveImportFile } from '@koora/storage';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { startFileImport } from '@/lib/imports';
import { importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';

// Vercel rejects request bodies over 4.5 MB before they reach this route, so
// cap below that. Larger files go straight to the bucket (upload-url, F3.8).
const MAX_BYTES = MAX_PROXIED_BYTES;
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

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const fileKey = await saveImportFile(file.name, Buffer.from(await file.arrayBuffer()));
  const started = await startFileImport({ organisationId, fileName: file.name, fileSize: file.size, fileKey }).catch(queueFailure);
  if (started instanceof NextResponse) return started;
  await audit({ id: manager.id, organisationId }, 'import.upload', { type: 'import', id: started.importRunId, label: file.name }, {
    bytes: file.size,
  });
  return NextResponse.json(started);
}
