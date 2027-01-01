import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createTestOrg, createTestUser, deleteTestOrg } from '../testing';

describe('the test helpers', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('touch no database but the test one', async () => {
    // Any use of this client fails the test: the helpers must refuse before reaching it.
    const prisma = new Proxy({}, { get: () => { throw new Error('reached the database'); } }) as PrismaClient;
    for (const [test, used] of [['', 'postgresql://localhost/real'], ['postgresql://localhost/throwaway', 'postgresql://localhost/real'], ['', '']]) {
      vi.stubEnv('TEST_DATABASE_URL', test);
      vi.stubEnv('DATABASE_URL', used);
      await expect(createTestOrg(prisma)).rejects.toThrow('only work on the test database');
      await expect(createTestUser(prisma, { organisationId: 'o' })).rejects.toThrow('only work on the test database');
      await expect(deleteTestOrg(prisma, 'o')).rejects.toThrow('only work on the test database');
    }
  });
});
