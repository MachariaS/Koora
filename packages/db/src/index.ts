import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['warn', 'error']
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export { recordActivation } from './activation';
export type { ActivationStep, PlatformRole } from '@prisma/client';
export * from './customFields';
export * from './datasets';
export * from './dimensions';
export * from './employeeMatch';
export * from './organisationDeletion';
export * from './memberships';
export * from './audit';
