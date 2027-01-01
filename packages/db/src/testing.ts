// Helpers for tests that run against a real Postgres database.
//
// Not exported from the package index: import it as '@koora/db/src/testing'
// from test files only. Point TEST_DATABASE_URL at a throwaway database
// (see docs/deployment.md, "Running the tests"); each test package's vitest
// setup copies it into DATABASE_URL before the Prisma client is created.

import { randomUUID } from 'node:crypto';
import type { PrismaClient, Role } from '@prisma/client';

/** True when a test database is configured. DB-backed suites skip without one. */
export const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

/**
 * Call from a vitest setup file. Routes the shared Prisma client to the test
 * database, and refuses to let CI quietly skip the database suites.
 */
export function useTestDatabase(): void {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    process.env.DATABASE_URL = url;
    return;
  }
  if (process.env.CI) {
    throw new Error('TEST_DATABASE_URL must be set in CI so the database tests run.');
  }
  // Without this, Prisma reads the address in .env, and a suite that forgot to skip would change a real database.
  process.env.DATABASE_URL = 'postgresql://set-test-database-url.invalid/none';
}

/**
 * Stops a helper that would write to any other database: a script run without
 * the setup file above gets the address in .env, which is someone's real one.
 */
function onlyTestDatabase(): void {
  if (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
    throw new Error('The test helpers only work on the test database. Call useTestDatabase() before the Prisma client is created.');
  }
}

/** Creates an organisation with a unique slug. Every fixture hangs off it. */
export async function createTestOrg(prisma: PrismaClient, name = 'Test Org') {
  onlyTestDatabase();
  return prisma.organisation.create({
    data: { name, slug: `test-${randomUUID()}` },
  });
}

/**
 * Creates a user working in the organisation, with the membership that puts
 * them in it (F4.2).
 */
export async function createTestUser(
  prisma: PrismaClient,
  data: { organisationId: string; role?: Role; email?: string; clerkId?: string; name?: string | null },
) {
  onlyTestDatabase();
  const tag = randomUUID();
  const role = data.role ?? 'MEMBER';
  return prisma.user.create({
    data: {
      clerkId: data.clerkId ?? `test-${tag}`,
      email: data.email ?? `${tag}@test.koora`,
      name: data.name ?? null,
      organisationId: data.organisationId,
      role,
      memberships: { create: { organisationId: data.organisationId, role } },
    },
  });
}

/** Deletes an organisation and everything created under it. */
export async function deleteTestOrg(prisma: PrismaClient, organisationId: string): Promise<void> {
  onlyTestDatabase();
  // Prisma reads "organisationId: undefined" as no filter at all, which would empty these tables for everyone.
  if (!organisationId) throw new Error('deleteTestOrg needs the ID of an organisation.');
  await prisma.offer.deleteMany({ where: { organisationId } });
  await prisma.application.deleteMany({ where: { pipelineRole: { organisationId } } });
  await prisma.pipelineRole.deleteMany({ where: { organisationId } });
  await prisma.employee.deleteMany({ where: { organisationId } });
  // FieldMappings and ImportRuns cascade with their DataSource.
  await prisma.dataSource.deleteMany({ where: { organisationId } });
  await prisma.organisation.delete({ where: { id: organisationId } });
}
