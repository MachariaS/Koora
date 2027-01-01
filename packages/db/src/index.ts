import { PrismaClient } from '@prisma/client';
import { waitUntil } from '@vercel/functions';
import { careForConnections, connectionUrl } from './connections';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

const onVercel = Boolean(process.env.VERCEL);

function createClient(): PrismaClient {
  const datasourceUrl = connectionUrl(process.env.DATABASE_URL, onVercel);
  const client = new PrismaClient({ log: ['warn', 'error'], ...(datasourceUrl ? { datasourceUrl } : {}) });
  return careForConnections(client, onVercel ? { idleMs: 1000, waitUntil } : {});
}

// One client per process, in production too: every extra client opens its own connections.
export const prisma = (globalForPrisma.prisma ??= createClient());

export { recordActivation } from './activation';
export type { ActivationStep, PlatformRole } from '@prisma/client';
export * from './customFields';
export * from './datasets';
export * from './purpose';
export * from './hiring';
export * from './workbook';
export * from './cleanup';
export * from './dimensions';
export * from './employeeMatch';
export * from './employeeValues';
export * from './managers';
export * from './organisationDeletion';
export * from './memberships';
export * from './audit';
