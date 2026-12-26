import { NextRequest, NextResponse } from 'next/server';
import {
  MIN_PUSH_INTERVAL_MS,
  PushApiError,
  pushKeyMatches,
  rowsOfPush,
  type PushApiCredentials,
} from '@koora/connectors';
import { prisma } from '@koora/db';
import { deleteImportFile, MAX_PROXIED_BYTES, saveImportFile } from '@koora/storage';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { findSheetImport, nextSyncJob } from '@/lib/sheetSources';

const NOT_ALLOWED = 'The key is wrong, or this push address no longer exists.';

function fail(error: string, status: number, headers?: Record<string, string>) {
  return NextResponse.json({ error }, { status, headers });
}

/**
 * Receives the rows of a push API source (D1.3). Each push holds every row and
 * replaces the last. The first push sends the columns to be mapped in Koora;
 * every later one is imported as mapped. Signed in with the source's key, not a user.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!key) return fail('Send the key as "Authorization: Bearer <key>".', 401);

  const source = await prisma.dataSource.findUnique({
    where: { id },
    select: { id: true, kind: true, status: true, organisationId: true, credentials: true },
  });
  const creds = (source?.credentials ?? null) as PushApiCredentials | null;
  // A missing source and a wrong key answer the same, so the address cannot be probed.
  if (!source || source.kind !== 'PUSH_API' || source.status === 'DISCONNECTED' || !creds?.keyHash || !pushKeyMatches(key, creds.keyHash)) {
    return fail(NOT_ALLOWED, 401);
  }

  const since = creds.lastPushAt ? Date.now() - Date.parse(creds.lastPushAt) : Infinity;
  if (since < MIN_PUSH_INTERVAL_MS) {
    const wait = Math.ceil((MIN_PUSH_INTERVAL_MS - since) / 1000);
    return fail(`Pushes must be at least ${MIN_PUSH_INTERVAL_MS / 1000} seconds apart. Try again in ${wait} seconds.`, 429, { 'Retry-After': String(wait) });
  }

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_PROXIED_BYTES) return fail('A push can be at most 4 MB. Send fewer columns, or ask about a larger limit.', 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_PROXIED_BYTES) return fail('A push can be at most 4 MB. Send fewer columns, or ask about a larger limit.', 413);

  let rows: Record<string, unknown>[];
  try {
    rows = rowsOfPush(JSON.parse(text));
  } catch (err) {
    if (err instanceof SyntaxError) return fail('The body is not valid JSON.', 400);
    if (err instanceof PushApiError) return fail(err.message, 422);
    throw err;
  }

  // Nothing is saved unless the rows can be imported (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const fileKey = await saveImportFile(`push-${id}.json`, Buffer.from(JSON.stringify(rows)));
  const next: PushApiCredentials = { ...creds, fileKey, lastPushAt: new Date().toISOString(), rowsReceived: rows.length };
  await prisma.dataSource.update({ where: { id }, data: { credentials: { ...next } } });
  if (creds.fileKey) {
    await deleteImportFile(creds.fileKey).catch((err) => {
      console.error('[push] could not delete the previous push:', err instanceof Error ? err.message : err);
    });
  }

  const sheet = await findSheetImport(id);
  if (!sheet) {
    // The first push: its columns are mapped in Koora before anything is imported.
    const run = await prisma.importRun.create({
      data: { dataSourceId: id, status: 'QUEUED', startedAt: new Date(), metadata: { fileName: 'Push API', sheet: true } },
      select: { id: true },
    });
    const queued = await addImportJob('parse-import', { importRunId: run.id, organisationId: source.organisationId }).catch(queueFailure);
    if (queued instanceof NextResponse) return queued;
    return NextResponse.json({ received: rows.length, status: 'mapping', message: 'Received. Map the columns in Koora; later pushes are imported as mapped.' }, { status: 202 });
  }

  const job = await nextSyncJob({ id, kind: 'PUSH_API', organisationId: source.organisationId });
  if ('error' in job) {
    return NextResponse.json({ received: rows.length, status: 'mapping', message: 'Received. The columns still need mapping in Koora, which will use these rows.' }, { status: 202 });
  }
  const queued = await addImportJob(job.name, job.data).catch(queueFailure);
  if (queued instanceof NextResponse) return queued;
  return NextResponse.json({ received: rows.length, status: 'importing', message: 'Received. The rows are being imported.' }, { status: 202 });
}
