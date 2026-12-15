import { prisma, recordAudit, type AuditAction, type AuditInput } from '@koora/db';

/**
 * Records something a signed-in person did in their organisation's audit log
 * (F4.5). Never throws; see recordAudit.
 */
export function audit(
  user: { id: string; organisationId: string },
  action: AuditAction,
  target?: AuditInput['target'],
  details?: AuditInput['details'],
  options: Pick<AuditInput, 'dedupeMinutes' | 'actorType'> = {},
): Promise<void> {
  return recordAudit(prisma, { organisationId: user.organisationId, userId: user.id, action, target, details, ...options });
}
