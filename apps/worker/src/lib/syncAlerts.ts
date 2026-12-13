// Sync failure tracking (F2.7). Every failed sync is recorded on its source;
// the people who run the organisation get one email when a source starts
// failing, not one per retry or per day it stays broken.

import { memberOfOrganisation, prisma } from '@koora/db';
import { appUrl, escapeHtml, sendEmail, type EmailResult } from './email.js';

export async function recordSyncSuccess(dataSourceId: string, at = new Date()): Promise<void> {
  await prisma.dataSource.update({
    where: { id: dataSourceId },
    data: { lastSyncAttemptAt: at, lastSyncError: null, syncFailureCount: 0 },
  });
}

/**
 * Records a sync that failed for good (the last retry). Returns the alert
 * result when this failure started a run of failures, otherwise null.
 */
export async function recordSyncFailure(dataSourceId: string, error: string, at = new Date()): Promise<EmailResult | null> {
  const source = await prisma.dataSource.update({
    where: { id: dataSourceId },
    data: {
      status: 'ERROR',
      lastSyncAttemptAt: at,
      lastSyncError: error.slice(0, 1000),
      syncFailureCount: { increment: 1 },
    },
    select: { name: true, organisationId: true, syncFailureCount: true },
  });
  if (source.syncFailureCount !== 1) return null;
  return sendSyncFailureAlert(source.organisationId, source.name, error);
}

async function alertRecipients(organisationId: string): Promise<string[]> {
  const admins = await prisma.user.findMany({
    where: memberOfOrganisation(organisationId, ['OWNER', 'ADMIN']),
    select: { email: true },
  });
  const people = admins.length
    ? admins
    : await prisma.user.findMany({ where: memberOfOrganisation(organisationId), select: { email: true } });
  return [...new Set(people.map((p) => p.email).filter(Boolean))];
}

async function sendSyncFailureAlert(organisationId: string, sourceName: string, error: string): Promise<EmailResult> {
  const link = appUrl('/data-sources');
  const reason = error.split('\n')[0]!.slice(0, 300);
  return sendEmail({
    to: await alertRecipients(organisationId),
    subject: `Koora could not sync ${sourceName}`,
    text: `The latest sync of ${sourceName} failed:\n\n${reason}\n\nYour dashboards show data from its last successful sync until this is fixed. Check the source: ${link}`,
    html: `<p>The latest sync of <strong>${escapeHtml(sourceName)}</strong> failed:</p><blockquote>${escapeHtml(reason)}</blockquote><p>Your dashboards show data from its last successful sync until this is fixed.</p><p><a href="${link}">Check the source</a></p>`,
  });
}
