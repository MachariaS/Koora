import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { importFileSize, isOrganisationUploadKey, maxImportBytes } from '@koora/storage';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { startFileImport } from '@/lib/imports';
import { importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { parseBody, uploadCompleteSchema } from '@/lib/validation';

/**
 * Starts the import of a file the browser uploaded straight to the bucket
 * (F3.8). The key must be one issued to the caller's organisation, and the
 * file must be there and within the limit.
 */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;

  const parsed = await parseBody(request, uploadCompleteSchema);
  if ('error' in parsed) return parsed.error;
  const { fileKey, fileName } = parsed.data;

  if (!isOrganisationUploadKey(user.organisationId, fileKey)) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }
  // Finishing twice (a retried request) gives back the same import.
  const existing = await prisma.importRun.findFirst({
    where: { metadata: { path: ['fileKey'], equals: fileKey }, dataSource: { organisationId: user.organisationId } },
    select: { id: true },
  });
  if (existing) return NextResponse.json({ importRunId: existing.id });

  const fileSize = await importFileSize(fileKey);
  if (fileSize === null) {
    return NextResponse.json({ error: 'The upload did not finish. Try again.' }, { status: 409 });
  }
  if (fileSize === 0 || fileSize > maxImportBytes(fileName)) {
    return NextResponse.json({ error: 'The file is empty or over the size limit.' }, { status: 422 });
  }

  if (!(await importQueueReady())) return queueDownResponse();
  const started = await startFileImport({ organisationId: user.organisationId, fileName, fileSize, fileKey }).catch(queueFailure);
  if (started instanceof NextResponse) return started;
  await audit(user, 'import.upload', { type: 'import', id: started.importRunId, label: fileName }, { bytes: fileSize });
  return NextResponse.json(started);
}
