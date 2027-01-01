import type { Job } from 'bullmq';
import { createHash } from 'node:crypto';
import { prisma, recordAudit } from '@koora/db';
import { currentRecipients, getReportRun, undelivered, type ReportAgency, type ReportRecipient, type ReportRunView } from '@koora/agent';
import { renderReportPdf, reportFileName } from '@koora/agent/report-pdf';
import { fetchLogo } from '@koora/connectors';
import { appUrl, escapeHtml, sendEmail, type EmailMessage, type EmailResult } from '../lib/email.js';

export interface ReportSendJobData {
  organisationId: string;
  runId: string;
}

type Send = (message: EmailMessage) => Promise<EmailResult>;

/** The email around the PDF. Only Koora users get a link: no one else can open it. An agency's name and logo go on top (F4.2). */
export function renderReportEmail(organisationName: string, run: ReportRunView, kind: ReportRecipient['kind'], agency: ReportAgency | null = null): Omit<EmailMessage, 'to'> {
  const summary = run.commentary.summary.trim();
  const link = kind === 'member' ? appUrl(`/reports/runs/${run.id}`) : null;
  const why = kind === 'member' ? 'You get this because someone in your organisation added you to this report in Koora.' : `${agency?.name ?? organisationName} sends you this report with Koora. To stop getting it, ask them to remove you.`;
  return {
    subject: `${organisationName}: ${run.title}, ${run.periodLabel}`.replace(/\s+/g, ' '),
    text: [...(agency ? [`Prepared by ${agency.name}`] : []), `${organisationName}`, `${run.title}, ${run.periodLabel}`, '', ...(summary ? [summary, ''] : []), 'The full report is attached as a PDF.', ...(link ? [`Open it in Koora: ${link}`] : []), '', why].join('\n'),
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:560px">` +
      (agency
        ? `<div style="border-bottom:1px solid #eee;padding-bottom:12px;margin-bottom:16px">` +
          (agency.logoUrl ? `<img src="${escapeHtml(agency.logoUrl)}" alt="${escapeHtml(agency.name)}" style="max-height:40px;max-width:200px;display:block;margin-bottom:6px">` : '') +
          `<span style="color:#666;font-size:12px">Prepared by ${escapeHtml(agency.name)}</span></div>`
        : '') +
      `<p style="color:#666;margin:0">${escapeHtml(organisationName)}</p>` +
      `<h2 style="margin:8px 0 16px">${escapeHtml(`${run.title}, ${run.periodLabel}`)}</h2>` +
      (summary ? `<p style="line-height:1.5">${escapeHtml(summary).replace(/\n+/g, '<br><br>')}</p>` : '') +
      `<p>The full report is attached as a PDF.</p>` +
      (link ? `<p><a href="${escapeHtml(link)}">Open it in Koora</a></p>` : '') +
      `<p style="color:#888;font-size:12px">${escapeHtml(why)}</p></div>`,
  };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const count = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/**
 * Emails an approved report (D4.4), one message per person so nobody sees the
 * other addresses. Each delivery is saved as it happens, so a retry only goes
 * to those who did not get it. Throws when some are left, for the queue to retry.
 */
export async function reportSendProcessor(
  job: Pick<Job<ReportSendJobData>, 'data'>,
  send: Send = (m) => sendEmail(m),
  pauseMs = 600,
  getLogo: (url: string) => Promise<Uint8Array | null> = fetchLogo,
): Promise<{ delivered: number; left: number }> {
  const { organisationId, runId } = job.data;
  // Claiming clears the last status. A draft (reopened since) is not sent.
  const claimed = await prisma.reportRun.updateMany({ where: { id: runId, organisationId, status: { in: ['APPROVED', 'SENT'] } }, data: { lastStatus: null } });
  if (claimed.count === 0) return { delivered: 0, left: 0 };
  const found = await getReportRun(organisationId, runId);
  if (!found) return { delivered: 0, left: 0 };
  const { run, report } = found;

  const finish = (lastStatus: string) => prisma.reportRun.updateMany({ where: { id: runId, organisationId }, data: { lastStatus: lastStatus.slice(0, 300) } });
  const reached = run.deliveredTo.length;
  let delivered = 0;
  let left = 0;
  let reason = '';
  let gone = 0;
  try {
    const waiting = undelivered(run);
    const recipients = await currentRecipients(organisationId, waiting);
    gone = waiting.length - recipients.length;
    if (recipients.length === 0 && reached === 0) {
      await finish('Not sent: none of the recipients are in the organisation any more.');
      return { delivered: 0, left: 0 };
    }
    const organisation = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { name: true } });
    const agency = report.agency ?? null;
    const logo = agency?.logoUrl ? await getLogo(agency.logoUrl) : null;
    const attachments = [{ filename: reportFileName(run), content: await renderReportPdf(organisation.name, run, report, logo) }];
    for (const [i, recipient] of recipients.entries()) {
      // The email provider allows two messages a second.
      if (i > 0 && pauseMs) await wait(pauseMs);
      const key = createHash('sha256').update(`${runId}:${run.revision}:${recipient.email}`).digest('hex');
      let outcome: EmailResult;
      try {
        outcome = await send({ to: [recipient.email], ...renderReportEmail(organisation.name, run, recipient.kind, agency), attachments, idempotencyKey: key });
      } catch (err) {
        outcome = { sent: false, reason: err instanceof Error ? err.message : String(err) };
      }
      if (!outcome.sent) {
        left += 1;
        reason = outcome.reason ?? 'unknown reason';
        continue;
      }
      delivered += 1;
      await prisma.reportRun.update({
        where: { id: runId },
        data: { deliveredTo: { push: recipient.email }, ...(reached + delivered === 1 ? { status: 'SENT', sentAt: new Date() } : {}) },
      });
    }
  } catch (err) {
    await finish(`Not sent: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]!}`);
    throw err;
  }

  const total = reached + delivered;
  await finish(
    (total ? `Sent to ${count(total)}.` : '') +
      (left ? `${total ? ' ' : ''}Not sent to ${count(left)}: ${reason}.` : '') +
      (gone ? ` Left out ${count(gone)} no longer in the organisation.` : ''),
  );
  if (delivered) {
    await recordAudit(prisma, {
      organisationId,
      action: 'report.send',
      target: { type: 'report', id: runId, label: `${run.title}, ${run.periodLabel}` },
      details: { sent: delivered, failed: left },
    });
  }
  console.log(`[report-send] ${runId}: sent ${delivered}, failed ${left}`);
  if (left) throw new Error(`Report ${runId} did not reach ${left} recipient(s): ${reason}`);
  return { delivered, left };
}
