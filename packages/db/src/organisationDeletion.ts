import type { PrismaClient } from '@prisma/client';

// ── Deleting an organisation (F3.9) ─────────────────────────────────────────
//
// An Owner can delete their organisation and everything in it. Uploaded files
// are deleted first (see importFileKeys), then every row, in one
// transaction, so a failure leaves the organisation whole.

/**
 * Every stored upload file of an organisation, or of one data source, that
 * the retention job has not deleted yet.
 */
export async function importFileKeys(
  prisma: PrismaClient,
  scope: { organisationId: string } | { dataSourceId: string },
): Promise<string[]> {
  const runs = await prisma.importRun.findMany({
    where: 'dataSourceId' in scope ? { dataSourceId: scope.dataSourceId } : { dataSource: { organisationId: scope.organisationId } },
    select: { metadata: true },
  });
  const keys = new Set<string>();
  for (const run of runs) {
    const metadata = (run.metadata ?? {}) as Record<string, unknown>;
    if (typeof metadata.fileKey === 'string' && !metadata.fileDeletedAt) keys.add(metadata.fileKey);
  }
  return [...keys];
}

/**
 * Deletes the organisation, all of its data and its members' accounts in
 * Koora. A member is kept, without an organisation, only when they still own
 * dashboards elsewhere. Signing in again starts a new, empty organisation.
 */
export async function deleteOrganisationRecords(
  prisma: PrismaClient,
  organisationId: string,
): Promise<{ usersDeleted: number }> {
  return prisma.$transaction(async (tx) => {
    const members = await tx.user.findMany({ where: { organisationId }, select: { id: true } });
    const memberIds = members.map((m) => m.id);

    // Rows whose link to the organisation does not cascade, children first.
    await tx.offer.deleteMany({ where: { organisationId } });
    await tx.application.deleteMany({ where: { pipelineRole: { organisationId } } });
    await tx.pipelineRole.deleteMany({ where: { organisationId } });
    await tx.employee.deleteMany({ where: { organisationId } });
    // Field mappings and import runs cascade with their data source.
    await tx.dataSource.deleteMany({ where: { organisationId } });
    // Everything else cascades with the organisation; members are set free.
    await tx.organisation.delete({ where: { id: organisationId } });

    await tx.user.updateMany({
      where: { removedFromOrganisationId: organisationId },
      data: { removedFromOrganisationId: null },
    });
    const deleted = await tx.user.deleteMany({
      where: { id: { in: memberIds }, dashboardLayouts: { none: {} } },
    });
    return { usersDeleted: deleted.count };
  }, { timeout: 60_000 });
}
