import type { Job, JobsOptions } from 'bullmq';
import { memberOfOrganisation, prisma, recordAudit } from '@koora/db';
import { createScheduledRun, nextReportTime, VersionError, type ReportRunView } from '@koora/agent';
import { REPORTS, isReportKey } from '@koora/analytics';
import { appUrl, escapeHtml, sendEmail, type EmailMessage, type EmailResult } from '../lib/email.js';
import type { ReportSendJobData } from './reportSend.js';

const SEND_OPTIONS: JobsOptions = { attempts: 3, backoff: { type: 'exponential', delay: 60_000 } };

export interface ReportQueue {
  add(name: 'report-send', data: ReportSendJobData, opts?: JobsOptions): Promise<unknown>;
}

type Send = (message: EmailMessage) => Promise<EmailResult>;

/** Tells the person who set the schedule, or the Owners if they can no longer approve, that a draft is waiting. */
async function askForReview(organisationId: string, setBy: string | null, run: ReportRunView, send: Send): Promise<boolean> {
  const setter = setBy ? await prisma.user.findFirst({ where: { id: setBy, ...memberOfOrganisation(organisationId, ['OWNER', 'ADMIN']) }, select: { email: true } }) : null;
  const reviewers = setter ? [setter] : await prisma.user.findMany({ where: memberOfOrganisation(organisationId, ['OWNER']), select: { email: true } });
  if (reviewers.length === 0) return false;
  const link = appUrl(`/reports/runs/${run.id}`);
  const title = `${run.title}, ${run.periodLabel}`;
  // Someone at an agency gets these for several clients, so each says whose it is.
  const { name } = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { name: true } });
  const people = `${run.recipients.length} ${run.recipients.length === 1 ? 'person' : 'people'}`;
  const outcome = await send({
    to: reviewers.map((r) => r.email),
    subject: `Ready for review (${name}): ${title}`.replace(/\s+/g, ' '),
    text: `${name}\n${title} is ready. Nothing is sent until you approve it; it will then go to ${people}.\n\nReview it: ${link}`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px"><p style="color:#666;margin:0">${escapeHtml(name)}</p><h2 style="margin:8px 0 16px">${escapeHtml(title)} is ready</h2><p>Nothing is sent until you approve it; it will then go to ${people}.</p><p><a href="${escapeHtml(link)}">Review it</a></p></div>`,
  });
  return outcome.sent;
}

/**
 * Hourly (D4): prepares every report whose time has passed. Each is claimed by
 * moving nextRunAt on first; if preparing fails, the time is put back so the
 * next hour tries again.
 */
export async function reportSchedulesProcessor(_job: Job | null, queue: ReportQueue, now = new Date(), send: Send = (m) => sendEmail(m)): Promise<{ prepared: string[]; failed: number }> {
  const due = await prisma.reportSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } } });
  const prepared: string[] = [];
  let failed = 0;
  for (const schedule of due) {
    const { id, organisationId, reportKey } = schedule;
    if (!isReportKey(reportKey)) continue;
    let lastStatus: string;
    try {
      const next = nextReportTime(REPORTS[reportKey].cadence, schedule, now);
      const claimed = await prisma.reportSchedule.updateMany({ where: { id, nextRunAt: schedule.nextRunAt }, data: { nextRunAt: next } });
      if (claimed.count === 0) continue;

      const { run, created } = await createScheduledRun(schedule, now);
      const target = { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` };
      if (created) {
        prepared.push(run.id);
        await recordAudit(prisma, { organisationId, action: 'report.draft', target, details: { scheduled: true } });
      }
      // An automatic report found unsent is one whose queueing failed last time.
      if (run.status === 'APPROVED' && run.scheduled && run.deliveredTo.length === 0) {
        await queue.add('report-send', { organisationId, runId: run.id }, { ...SEND_OPTIONS, jobId: `report-send-${run.id}-${now.getTime()}` });
        lastStatus = `${run.periodLabel} prepared and sent for delivery.`;
      } else if (created) {
        const told = await askForReview(organisationId, schedule.updatedByUserId, run, send).catch(() => false);
        lastStatus = `${run.periodLabel} is ready for review.${told ? '' : ' The email about it could not be sent.'}`;
      } else {
        lastStatus = `${run.periodLabel} had already been prepared.`;
      }
    } catch (err) {
      const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 200);
      lastStatus = `Not prepared: ${reason}`;
      failed += 1;
      console.error(`[report-schedules] ${id}: ${reason}`);
      // Nothing to report is not a fault: wait for the next period.
      if (!(err instanceof VersionError)) await prisma.reportSchedule.updateMany({ where: { id, enabled: true }, data: { nextRunAt: schedule.nextRunAt } });
    }
    await prisma.reportSchedule.updateMany({ where: { id }, data: { lastStatus } });
  }
  if (due.length) console.log(`[report-schedules] prepared ${prepared.length}, failed ${failed}`);
  return { prepared, failed };
}
