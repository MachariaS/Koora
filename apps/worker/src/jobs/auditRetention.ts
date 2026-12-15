import type { Job } from 'bullmq';
import { prisma, purgeOldAuditEvents, AUDIT_RETENTION_DAYS } from '@koora/db';

/** Daily (F4.5): deletes audit log entries older than 12 months. */
export async function auditRetentionProcessor(_job: Job | null, now = new Date()): Promise<{ deleted: number }> {
  const deleted = await purgeOldAuditEvents(prisma, now);
  if (deleted > 0) console.log(`[audit-retention] deleted ${deleted} entries older than ${AUDIT_RETENTION_DAYS} days`);
  return { deleted };
}
