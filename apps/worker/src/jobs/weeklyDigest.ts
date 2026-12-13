import type { Job } from 'bullmq';
import { memberOfOrganisation, prisma } from '@koora/db';
import { buildDigest, nextWeeklyTime, type Digest } from '@koora/agent';
import { appUrl, escapeHtml, sendEmail, type EmailMessage, type EmailResult } from '../lib/email.js';

export interface WeeklyDigestResult {
  sent: string[];
  skipped: string[];
}

type Send = (message: EmailMessage) => Promise<EmailResult>;

const arrow = (d: Digest['changes'][number]['direction']) => (d === 'up' ? '▲' : d === 'down' ? '▼' : '•');
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : 'no change');

/** Renders the channel-neutral digest as an email. */
export function renderDigestEmail(digest: Digest): Omit<EmailMessage, 'to'> {
  const { headline, changes } = digest;
  const headlineText = `${headline.label}: ${headline.value} (${signed(headline.change)} on last week)`;
  const { agency } = digest;
  const subject = agency
    ? `${agency.name} weekly report for ${digest.organisationName}: ${digest.periodLabel}`
    : `Koora weekly digest for ${digest.organisationName}: ${digest.periodLabel}`;
  const dashboard = appUrl('/dashboard');

  const textLines = [
    ...(agency ? [`Prepared by ${agency.name}`] : []),
    `${digest.organisationName}: ${digest.periodLabel}`,
    '',
    headlineText,
    '',
    changes.length ? 'Biggest changes' : 'No metric moved noticeably this period.',
    ...changes.flatMap((c) => [``, `${arrow(c.direction)} ${c.label}: ${c.formattedValue}`, c.explanation, `See the chart: ${appUrl(c.link)}`]),
    '',
    `Open your dashboard: ${dashboard}`,
    '',
    'You get this because someone in your organisation added you in Koora Settings → Weekly digest.',
  ];

  const changeHtml = changes
    .map(
      (c) =>
        `<tr><td style="padding:12px 0;border-top:1px solid #eee"><strong>${arrow(c.direction)} ${escapeHtml(c.label)}: ${escapeHtml(c.formattedValue)}</strong><br>` +
        `<span style="color:#444">${escapeHtml(c.explanation)}</span><br>` +
        `<a href="${escapeHtml(appUrl(c.link))}">See the chart</a></td></tr>`,
    )
    .join('');
  const html =
    `<div style="font-family:system-ui,sans-serif;max-width:560px">` +
    (agency
      ? `<div style="margin:0 0 16px">` +
        (agency.logoUrl ? `<img src="${escapeHtml(agency.logoUrl)}" alt="${escapeHtml(agency.name)}" style="max-height:40px;max-width:200px;display:block;margin-bottom:6px">` : '') +
        `<span style="color:#666;font-size:12px">Prepared by ${escapeHtml(agency.name)}</span></div>`
      : '') +
    `<p style="color:#666;margin:0">${escapeHtml(digest.organisationName)} · ${escapeHtml(digest.periodLabel)}</p>` +
    `<h2 style="margin:8px 0 16px">${escapeHtml(headlineText)}</h2>` +
    (changes.length
      ? `<h3 style="margin:0">Biggest changes</h3><table style="width:100%;border-collapse:collapse">${changeHtml}</table>`
      : `<p>No metric moved noticeably this period.</p>`) +
    `<p><a href="${escapeHtml(dashboard)}">Open your dashboard</a></p>` +
    `<p style="color:#888;font-size:12px">You get this because someone in your organisation added you in Koora Settings → Weekly digest.</p>` +
    `</div>`;

  return { subject, text: textLines.join('\n'), html };
}

/**
 * Hourly (F2.6): sends the weekly digest to every organisation whose send
 * time has passed. Each run is claimed by moving nextSendAt on first, so a
 * slow send is never repeated; digests missed while the worker was down go
 * out at the next tick. Recipients are checked against the organisation's
 * current users, so someone who has left stops getting it.
 */
export async function weeklyDigestProcessor(_job: Job | null, now = new Date(), send: Send = (m) => sendEmail(m)): Promise<WeeklyDigestResult> {
  const due = await prisma.digestSettings.findMany({
    where: { enabled: true, nextSendAt: { lte: now } },
    select: { id: true, organisationId: true, dayOfWeek: true, hour: true, recipients: true, nextSendAt: true },
  });

  const result: WeeklyDigestResult = { sent: [], skipped: [] };
  for (const settings of due) {
    const claimed = await prisma.digestSettings.updateMany({
      where: { id: settings.id, nextSendAt: settings.nextSendAt },
      data: { nextSendAt: nextWeeklyTime(settings.dayOfWeek, settings.hour, now) },
    });
    if (claimed.count === 0) continue;

    let status: string;
    try {
      const members = await prisma.user.findMany({ where: memberOfOrganisation(settings.organisationId), select: { email: true } });
      const current = new Set(members.map((m) => m.email.toLowerCase()));
      const to = settings.recipients.filter((r) => current.has(r.toLowerCase()));
      if (to.length === 0) {
        status = 'Not sent: none of the recipients are in the organisation any more.';
      } else {
        const outcome = await send({ to, ...renderDigestEmail(await buildDigest(settings.organisationId, now)) });
        status = outcome.sent ? `Sent to ${to.length} recipient${to.length === 1 ? '' : 's'}.` : `Not sent: ${outcome.reason ?? 'unknown reason'}.`;
        if (outcome.sent) result.sent.push(settings.organisationId);
      }
    } catch (err) {
      status = `Not sent: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 200)}`;
      console.error(`[weekly-digest] ${settings.organisationId}: ${status}`);
    }
    if (!result.sent.includes(settings.organisationId)) result.skipped.push(settings.organisationId);
    await prisma.digestSettings.update({
      where: { id: settings.id },
      data: { lastStatus: status, ...(result.sent.includes(settings.organisationId) ? { lastSentAt: now } : {}) },
    });
  }
  if (due.length) console.log(`[weekly-digest] sent ${result.sent.length}, skipped ${result.skipped.length}`);
  return result;
}
