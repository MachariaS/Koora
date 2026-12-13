// Weekly digest (F2.6). Who gets it and when lives in DigestSettings, set in
// Settings or by approving the agent's schedule_report proposal (which undo
// reverts). buildDigest returns channel-neutral content: aggregates, a short
// explanation and a link for each change, so email today and Slack later can
// render the same thing. People are never named; only metrics are.

import { z } from 'zod';
import { memberOfOrganisation, prisma } from '@koora/db';
import { Prisma, type DigestSettings } from '@prisma/client';
import { CUSTOM_CARD_PRESETS, detectAnomalies, getHeadcount, type AnomalyCandidate, type MetricConfig } from '@koora/analytics';
import { registerProposalHandler, VersionError } from './versions';
import { loadApprovedMetrics } from './registry';
import { cardMetric, explainChange, type PeriodDays } from './explain';
import type { WidgetInstance } from './widgets';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const DIGEST_MAX_CHANGES = 5;
/** Moves smaller than this (in percent) are noise, not news. */
export const DIGEST_MIN_CHANGE_PCT = 1;
export const DIGEST_DEFAULT_HOUR = 6;

// ── Settings ────────────────────────────────────────────────────────────────

export const digestSettingsSchema = z
  .object({
    enabled: z.boolean(),
    dayOfWeek: z.number().int().min(0).max(6),
    hour: z.number().int().min(0).max(23),
    recipients: z.array(z.string().trim().toLowerCase().email()).max(20),
  })
  .refine((s) => !s.enabled || s.recipients.length > 0, { message: 'Choose at least one recipient.', path: ['recipients'] });
export type DigestSettingsInput = z.infer<typeof digestSettingsSchema>;

export interface DigestSettingsView {
  enabled: boolean;
  dayOfWeek: number;
  hour: number;
  recipients: string[];
  nextSendAt: string | null;
  lastSentAt: string | null;
  lastStatus: string | null;
  /** Koora users of the organisation: the people who can be recipients. */
  members: Array<{ email: string; name: string | null }>;
}

/** The first time on `dayOfWeek` at `hour`:00 UTC strictly after `from`. */
export function nextWeeklyTime(dayOfWeek: number, hour: number, from: Date): Date {
  const at = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), hour));
  at.setUTCDate(at.getUTCDate() + ((dayOfWeek - at.getUTCDay() + 7) % 7));
  if (at.getTime() <= from.getTime()) at.setUTCDate(at.getUTCDate() + 7);
  return at;
}

async function memberEmails(organisationId: string): Promise<Map<string, { email: string; name: string | null }>> {
  const users = await prisma.user.findMany({
    where: memberOfOrganisation(organisationId),
    select: { email: true, name: true },
    orderBy: { email: 'asc' },
  });
  return new Map(users.map((u) => [u.email.toLowerCase(), { email: u.email, name: u.name }]));
}

/** Throws unless every recipient is a Koora user of the organisation. */
async function checkRecipients(organisationId: string, recipients: string[]): Promise<string[]> {
  const members = await memberEmails(organisationId);
  const unique = [...new Set(recipients.map((r) => r.trim().toLowerCase()))];
  const outsiders = unique.filter((r) => !members.has(r));
  if (outsiders.length) {
    throw new VersionError(`Only Koora users in this organisation can receive the digest (${outsiders.length} address${outsiders.length === 1 ? ' is' : 'es are'} not).`);
  }
  return unique;
}

function toView(row: DigestSettings | null, members: Map<string, { email: string; name: string | null }>): DigestSettingsView {
  return {
    enabled: row?.enabled ?? false,
    dayOfWeek: row?.dayOfWeek ?? 1,
    hour: row?.hour ?? DIGEST_DEFAULT_HOUR,
    recipients: row?.recipients ?? [],
    nextSendAt: row?.nextSendAt?.toISOString() ?? null,
    lastSentAt: row?.lastSentAt?.toISOString() ?? null,
    lastStatus: row?.lastStatus ?? null,
    members: [...members.values()],
  };
}

export async function getDigestSettings(organisationId: string): Promise<DigestSettingsView> {
  const [row, members] = await Promise.all([
    prisma.digestSettings.findUnique({ where: { organisationId } }),
    memberEmails(organisationId),
  ]);
  return toView(row, members);
}

export async function saveDigestSettings(
  organisationId: string,
  userId: string,
  input: DigestSettingsInput,
  now: Date = new Date(),
): Promise<DigestSettingsView> {
  const settings = digestSettingsSchema.parse(input);
  const recipients = await checkRecipients(organisationId, settings.recipients);
  const data = {
    enabled: settings.enabled,
    dayOfWeek: settings.dayOfWeek,
    hour: settings.hour,
    recipients,
    nextSendAt: settings.enabled ? nextWeeklyTime(settings.dayOfWeek, settings.hour, now) : null,
    updatedByUserId: userId,
    // A person's own edit replaces whatever the agent set, so undoing that
    // agent change no longer touches these settings.
    versionId: null,
    previous: Prisma.DbNull,
  };
  await prisma.digestSettings.upsert({ where: { organisationId }, create: { organisationId, ...data }, update: data });
  return getDigestSettings(organisationId);
}

interface PreviousSettings {
  existed: boolean;
  enabled?: boolean;
  dayOfWeek?: number;
  hour?: number;
  recipients?: string[];
}

registerProposalHandler('schedule_report', {
  async apply(item, ctx) {
    // Checked again on approval: someone may have left since the proposal.
    const recipients = await checkRecipients(ctx.organisationId, item.report.recipients);
    if (recipients.length === 0) throw new VersionError('Choose at least one recipient.');
    const existing = await prisma.digestSettings.findUnique({ where: { organisationId: ctx.organisationId } });
    const previous: PreviousSettings = existing
      ? { existed: true, enabled: existing.enabled, dayOfWeek: existing.dayOfWeek, hour: existing.hour, recipients: existing.recipients }
      : { existed: false };
    const hour = existing?.hour ?? DIGEST_DEFAULT_HOUR;
    const data = {
      enabled: true,
      dayOfWeek: item.report.dayOfWeek,
      hour,
      recipients,
      nextSendAt: nextWeeklyTime(item.report.dayOfWeek, hour, new Date()),
      updatedByUserId: ctx.userId,
      versionId: ctx.versionId,
      previous: previous as unknown as Prisma.InputJsonValue,
    };
    await prisma.digestSettings.upsert({
      where: { organisationId: ctx.organisationId },
      create: { organisationId: ctx.organisationId, ...data },
      update: data,
    });
  },
  async undo(_item, ctx) {
    const row = await prisma.digestSettings.findUnique({ where: { organisationId: ctx.organisationId } });
    // Changed by hand (or by a later agent change) since: leave it alone.
    if (!row || row.versionId !== ctx.versionId) return;
    const prev = (row.previous ?? { existed: false }) as unknown as PreviousSettings;
    const enabled = prev.existed ? Boolean(prev.enabled) : false;
    const dayOfWeek = prev.dayOfWeek ?? 1;
    const hour = prev.hour ?? DIGEST_DEFAULT_HOUR;
    await prisma.digestSettings.update({
      where: { id: row.id },
      data: {
        enabled,
        dayOfWeek,
        hour,
        recipients: prev.recipients ?? [],
        nextSendAt: enabled ? nextWeeklyTime(dayOfWeek, hour, new Date()) : null,
        updatedByUserId: ctx.userId,
        versionId: null,
        previous: Prisma.DbNull,
      },
    });
  },
});

// ── Content ─────────────────────────────────────────────────────────────────

export interface DigestChange {
  key: string;
  label: string;
  value: number | null;
  formattedValue: string;
  previousValue: number;
  changePercent: number;
  direction: 'up' | 'down' | 'flat';
  /** One or two sentences: what moved, and where most of it came from. */
  explanation: string;
  /** App path that shows the number (prefix with the app's address). */
  link: string;
}

export interface Digest {
  organisationName: string;
  /** The agency managing the organisation (F4.2), whose name and logo brand the report. */
  agency: { name: string; logoUrl: string | null } | null;
  periodLabel: string;
  generatedAt: string;
  headline: { label: string; value: number; previousValue: number; change: number };
  changes: DigestChange[];
}

const WINDOW_DAYS: Partial<Record<NonNullable<MetricConfig['dateWindow']>, PeriodDays>> = {
  last_30: 30,
  last_90: 90,
  last_365: 365,
};

const WINDOW_LABELS: Partial<Record<NonNullable<MetricConfig['dateWindow']>, string>> = {
  last_7: 'the previous 7 days',
  last_30: 'the previous 30 days',
  last_90: 'the previous 90 days',
  last_365: 'the previous year',
  this_year: 'the same point last year',
};

function configKey(config: MetricConfig): string {
  const { comparison: _c, ...rest } = config;
  return JSON.stringify(rest, Object.keys(rest).sort());
}

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 1 }));
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n))}`;

interface Source {
  config: MetricConfig;
  link: string;
}

/** Candidates beyond the presets: approved metrics and custom cards on dashboards, deduplicated. */
async function gatherCandidates(organisationId: string): Promise<{ candidates: AnomalyCandidate[]; sources: Map<string, Source> }> {
  const seen = new Set(Object.values(CUSTOM_CARD_PRESETS).map((p) => configKey(p.config)));
  const sources = new Map<string, Source>();
  for (const [key, preset] of Object.entries(CUSTOM_CARD_PRESETS)) sources.set(key, { config: preset.config, link: '/dashboard' });

  const candidates: AnomalyCandidate[] = [];
  const add = (key: string, label: string, config: MetricConfig, link: string) => {
    const k = configKey(config);
    if (seen.has(k)) return;
    seen.add(k);
    candidates.push({ key, label, config });
    sources.set(key, { config, link });
  };

  for (const metric of await loadApprovedMetrics(organisationId)) {
    add(`metric:${metric.key}`, metric.name, metric.config, '/dashboard');
  }

  const layouts = await prisma.dashboardLayout.findMany({
    where: { organisationId },
    select: { id: true, layoutConfig: true },
    orderBy: { updatedAt: 'desc' },
  });
  for (const layout of layouts) {
    const widgets = ((layout.layoutConfig as { widgets?: unknown } | null)?.widgets ?? []) as WidgetInstance[];
    if (!Array.isArray(widgets)) continue;
    for (const widget of widgets) {
      if (!widget || typeof widget !== 'object' || !widget.config) continue;
      const config = cardMetric(widget);
      if (!config) continue;
      const title = typeof widget.config.title === 'string' && widget.config.title.trim() ? widget.config.title.trim() : 'Custom card';
      add(`card:${layout.id}:${widget.id}`, title, config, `/dashboard?layout=${layout.id}`);
    }
  }
  return { candidates, sources };
}

async function contributorSentence(organisationId: string, config: MetricConfig, now: Date): Promise<string | null> {
  const periodDays = config.dateWindow ? WINDOW_DAYS[config.dateWindow] : undefined;
  if (!periodDays || !config.dateField) return null;
  try {
    const explained = await explainChange({ organisationId, orgMetrics: [] }, { metricConfig: config, periodDays }, now);
    const top = explained.topContributors.filter((c) => c.change !== 0).slice(0, 2);
    if (!top.length) return null;
    const parts = top.map((c) => `${c.label} (${c.dimension.toLowerCase()}, ${signed(c.change)})`);
    return `Most of it came from ${parts.join(' and ')}.`;
  } catch {
    return null;
  }
}

/** The digest for one organisation: the biggest moves this period, explained. */
export async function buildDigest(organisationId: string, now: Date = new Date()): Promise<Digest> {
  const org = await prisma.organisation.findUniqueOrThrow({
    where: { id: organisationId },
    select: { name: true, managedBy: { select: { name: true, brandLogoUrl: true } } },
  });
  const { candidates, sources } = await gatherCandidates(organisationId);
  const moves = (await detectAnomalies(organisationId, candidates, DIGEST_MIN_CHANGE_PCT)).slice(0, DIGEST_MAX_CHANGES);

  const changes = await Promise.all(
    moves.map(async (m): Promise<DigestChange> => {
      const source = sources.get(m.key);
      const against = (source?.config.dateWindow && WINDOW_LABELS[source.config.dateWindow]) ?? 'the previous period';
      const verb = m.direction === 'up' ? 'rose' : m.direction === 'down' ? 'fell' : 'held';
      let explanation = `${m.label} ${verb} ${fmt(Math.abs(m.changePercent))}% to ${m.formattedValue}, against ${fmt(m.previousValue)} in ${against}.`;
      const why = source ? await contributorSentence(organisationId, source.config, now) : null;
      if (why) explanation += ` ${why}`;
      return {
        key: m.key,
        label: m.label,
        value: m.value,
        formattedValue: m.formattedValue,
        previousValue: m.previousValue,
        changePercent: m.changePercent,
        direction: m.direction,
        explanation,
        link: source?.link ?? '/dashboard',
      };
    }),
  );

  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const [headcount, headcountWeekAgo] = await Promise.all([getHeadcount(organisationId, now), getHeadcount(organisationId, weekAgo)]);
  const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  return {
    organisationName: org.name,
    agency: org.managedBy ? { name: org.managedBy.name, logoUrl: org.managedBy.brandLogoUrl } : null,
    periodLabel: `Week to ${day(new Date(now.getTime() - HOUR_MS))}`,
    generatedAt: now.toISOString(),
    headline: { label: 'Headcount', value: headcount, previousValue: headcountWeekAgo, change: headcount - headcountWeekAgo },
    changes,
  };
}
