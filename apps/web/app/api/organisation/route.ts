import { NextRequest, NextResponse } from 'next/server';
import { deleteOrganisationRecords, importFileKeys, prisma } from '@koora/db';
import { deleteImportFile, listImportFiles, uploadPrefix } from '@koora/storage';
import { requireOrgUser } from '@/lib/agent/session';
import { deleteOrganisationSchema, parseBody } from '@/lib/validation';

/** The organisation's name, and whether the caller may delete it. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const org = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } });
  if (!org) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return NextResponse.json({ name: org.name, canDelete: user.role === 'OWNER' });
}

/**
 * Deletes the caller's organisation and everything in it (F3.9): uploaded
 * files first, then every row, then the members' Koora accounts. Owner only,
 * confirmed by typing the organisation's name. It cannot be undone.
 */
export async function DELETE(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== 'OWNER') {
    return NextResponse.json({ error: 'Only the Owner can delete the organisation.' }, { status: 403 });
  }

  const parsed = await parseBody(request, deleteOrganisationSchema);
  if ('error' in parsed) return parsed.error;

  const organisationId = user.organisationId;
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { name: true } });
  if (!org) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (parsed.data.confirmName !== org.name.trim()) {
    return NextResponse.json({ error: 'Type the organisation’s name exactly to confirm.' }, { status: 422 });
  }

  const importing = await prisma.importRun.count({
    where: { dataSource: { organisationId }, status: { in: ['QUEUED', 'PROCESSING'] } },
  });
  if (importing > 0) {
    return NextResponse.json(
      { error: 'An import is still running. Delete the organisation when it finishes.' },
      { status: 409 },
    );
  }

  // Files go first: if one cannot be deleted, nothing else is.
  try {
    const keys = new Set(await importFileKeys(prisma, { organisationId }));
    for (const file of await listImportFiles(uploadPrefix(organisationId))) keys.add(file.key);
    for (const key of keys) await deleteImportFile(key);
  } catch (err) {
    console.error('[organisation] could not delete uploaded files', err);
    return NextResponse.json(
      { error: 'Could not delete the uploaded files, so nothing was deleted. Try again in a few minutes.' },
      { status: 502 },
    );
  }

  await deleteOrganisationRecords(prisma, organisationId);
  // Someone who belongs to another organisation (F4.2) has moved to it and keeps their account.
  const after = await prisma.user.findUnique({ where: { id: user.id }, select: { organisationId: true } });
  return NextResponse.json({ ok: true, switchedTo: after?.organisationId ?? null });
}
