import type { Job } from 'bullmq';
import { prisma } from '@koora/db';
import { alertEmails, alertsEmailed, checkAlerts, claimDueChecks, type AlertEmail } from '@koora/agent';
import { appUrl, escapeHtml, sendEmail, type EmailMessage, type EmailResult } from '../lib/email.js';

type Send = (message: EmailMessage) => Promise<EmailResult>;

/** What one person has not been told yet, as an email. It names teams and numbers, never people. */
export function renderAlertEmail({ organisationName, alerts, more }: AlertEmail): Omit<EmailMessage, 'to'> {
  const link = (id: string) => appUrl(`/alerts?alert=${encodeURIComponent(id)}`);
  const count = alerts.length + more;
  const rest = more ? `And ${more} more in Koora: ${appUrl('/alerts')}` : null;
  const why = 'You get this because you asked for emails about new alerts. You can turn them off on the Alerts page.';
  return {
    subject: `${organisationName}: ${count === 1 ? alerts[0]!.title : `${count} new alerts`}`.replace(/\s+/g, ' '),
    text: [organisationName, ...alerts.flatMap((a) => ['', a.title, a.detail, `See it in Koora: ${link(a.id)}`]), ...(rest ? ['', rest] : []), '', why].join('\n'),
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:560px"><p style="color:#666;margin:0 0 8px">${escapeHtml(organisationName)}</p>` +
      alerts
        .map(
          (a) =>
            `<div style="padding:12px 0;border-top:1px solid #eee"><strong>${escapeHtml(a.title)}</strong><br><span style="color:#444">${escapeHtml(a.detail)}</span><br>` +
            `<a href="${escapeHtml(link(a.id))}">See it in Koora</a></div>`,
        )
        .join('') +
      (more ? `<p>And <a href="${escapeHtml(appUrl('/alerts'))}">${more} more in Koora</a>.</p>` : '') +
      `<p style="color:#888;font-size:12px">${why}</p></div>`,
  };
}

/**
 * Hourly (A1): checks the dashboards of every organisation where it is past
 * five in the morning, and emails what is new to the people who asked. Each
 * check is claimed first; one that fails is tried again the next hour. An
 * email that could not be sent goes out with the next night's.
 */
export async function nightlyWatchProcessor(_job: Job | null, now = new Date(), send: Send = (m) => sendEmail(m), check: typeof checkAlerts = checkAlerts): Promise<{ checked: number; failed: number; emailed: number }> {
  const result = { checked: 0, failed: 0, emailed: 0 };
  for (const organisationId of await claimDueChecks(now)) {
    try {
      await check(organisationId, now);
      result.checked += 1;
    } catch (err) {
      result.failed += 1;
      console.error(`[nightly-watch] ${organisationId}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
      await prisma.alertSettings.updateMany({ where: { organisationId }, data: { nextCheckAt: now } });
      continue;
    }
    for (const email of await alertEmails(organisationId, now)) {
      try {
        const { sent } = await send({ to: [email.to], ...renderAlertEmail(email), idempotencyKey: `alerts-${email.membershipId}-${email.upTo.getTime()}` });
        if (!sent) continue;
        await alertsEmailed(email);
        result.emailed += 1;
      } catch (err) {
        console.error(`[nightly-watch] ${organisationId}: an email was not sent: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
      }
    }
  }
  if (result.checked || result.failed) console.log(`[nightly-watch] checked ${result.checked}, failed ${result.failed}, emailed ${result.emailed}`);
  return result;
}
