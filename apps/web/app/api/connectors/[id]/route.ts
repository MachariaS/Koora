import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { importFileKeys, prisma } from '@koora/db';
import { deleteImportFile } from '@koora/storage';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Returns the data source if it belongs to the caller's organisation. */
async function findOwnedSource(clerkId: string, dataSourceId: string) {
  const [user, dataSource] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id: dataSourceId }, select: { id: true, organisationId: true, name: true } }),
  ]);
  if (!dataSource || !user?.organisationId || dataSource.organisationId !== user.organisationId) {
    return null;
  }
  return dataSource;
}

/** Rename a data source. Body: { name: string } */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const source = await findOwnedSource(clerkId, id);
  if (!source) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  let name: unknown;
  try {
    ({ name } = (await request.json()) as { name?: unknown });
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
    return NextResponse.json({ error: 'Name must be 1–120 characters.' }, { status: 422 });
  }

  const updated = await prisma.dataSource.update({
    where: { id },
    data: { name: name.trim() },
    select: { id: true, name: true },
  });
  await audit(manager, 'source.update', { type: 'source', id, label: updated.name }, { renamedFrom: source.name });
  return NextResponse.json(updated);
}

/**
 * Delete a data source. Its uploaded files are deleted first (F3.9); field
 * mappings and import history cascade.
 * With ?purge=1 the employee, pipeline and dataset records imported from it are
 * deleted too; otherwise they are kept and simply unlinked.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const source = await findOwnedSource(clerkId, dataSourceId);
  if (!source) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const purge = request.nextUrl.searchParams.get('purge') === '1';

  // Files first: once the import runs are gone, nothing points to them.
  try {
    for (const key of await importFileKeys(prisma, { dataSourceId })) await deleteImportFile(key);
  } catch (err) {
    console.error('[data-sources] could not delete uploaded files', err);
    return NextResponse.json(
      { error: 'Could not delete the uploaded files, so the source was kept. Try again in a few minutes.' },
      { status: 502 },
    );
  }

  await prisma.$transaction([
    ...(purge
      ? [
          prisma.offer.deleteMany({ where: { dataSourceId } }),
          prisma.application.deleteMany({ where: { dataSourceId } }),
          prisma.pipelineRole.deleteMany({ where: { dataSourceId } }),
          prisma.employee.deleteMany({ where: { dataSourceId } }),
          prisma.datasetRow.deleteMany({ where: { dataSourceId } }),
        ]
      : []),
    prisma.dataSource.delete({ where: { id: dataSourceId } }),
  ]);

  await audit(manager, 'source.delete', { type: 'source', id: dataSourceId, label: source.name }, {
    importedRecords: purge ? 'deleted' : 'kept',
  });
  return NextResponse.json({ ok: true, purged: purge });
}
