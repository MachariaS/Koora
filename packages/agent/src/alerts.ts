// Alerts (A1). Every night the numbers on an organisation's dashboards are
// compared, month by month, with the year before (watch.ts in
// @koora/analytics), and a month that stands out becomes one alert. No AI:
// the same data always gives the same alerts, and each says how it was found.
//
// The list belongs to the organisation. What someone muted, has seen and is
// emailed about is their own, and an alert that reads a restricted field is
// for Owners and Admins.

import { prisma } from '@koora/db';
import { Prisma, type Alert, type Role } from '@prisma/client';
import {
  WATCHED_MONTHS,
  dimensionFieldFor,
  fieldsWatched,
  filterKeyFor,
  getMetricFields,
  monthOf,
  monthStart,
  recordsBehind,
  restrictedFieldsUsed,
  watchFields,
  watchNumbers,
  type Finding,
  type FoundRecord,
  type MetricFieldRegistry,
  type Watch,
  type WatchGroup,
} from '@koora/analytics';
import { dimensionValueKey } from '@koora/db';
import { planCard, type CardPlan } from './alertCards';
import { monthKey, wordAlert, type AlertContent } from './alertWords';
import { widgetLabel } from './layout';
import { ALERT_SENSITIVITIES, type AlertSensitivity } from './organisationOptions';
import { nextDailyTime, wallClock } from './reports';
import { canManage } from './team';
import { VersionError } from './versions';
import type { LayoutConfig, WidgetInstance } from './widgets';

/** The check runs at this hour on the organisation's own clock, so that new alerts are there in the morning. */
export const ALERT_HOUR = 5;
/** Most events raised from one check, the most unusual first. Data that needs more has another problem. */
const MAX_EVENTS = 30;
const MAX_CARDS = 20;
/** Alerts about months longer ago than this are deleted. */
const KEEP_MONTHS = 24;
/** An alert this old is no news, so it is not emailed any more. */
const EMAIL_DAYS = 7;
/** Most alerts in one email, and most in the list. */
export const ALERT_EMAIL_LIMIT = 10;
const LIST_LIMIT = 100;
const DAY_MS = 86_400_000;

/** A card that shows the number an alert is about. */
export interface AlertCard {
  layoutId: string;
  widgetId: string;
  title: string;
  /** False when the card shows where things stand, and this is what changed it. */
  direct: boolean;
  /** It draws the months side by side. */
  overTime: boolean;
  /** Muting this key stops the alert for this card. */
  mute: string;
}

/** What a check covered. */
export interface AlertCheck {
  cards: number;
  /** Cards at least one number of could be checked. */
  followed: number;
  /** Cards, or parts of them, that could not be checked, each with why. */
  leftOut: Array<{ title: string; reason: string }>;
}

const sensitivityOf = (value: string | undefined): AlertSensitivity => (value && value in ALERT_SENSITIVITIES ? (value as AlertSensitivity) : 'balanced');

/** Midnight UTC of the day it is on the organisation's own clock: dates from a spreadsheet are kept that way. */
function localDay(timezone: string, at: Date): Date {
  const local = wallClock(timezone, at);
  return new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
}

function readsRestricted(watch: Watch, group: WatchGroup | null, fields: MetricFieldRegistry): boolean {
  const filters = [...fieldsWatched(watch), ...(group ? [group.field] : [])].map((field) => ({ field, operator: 'is_not_null' as const }));
  return restrictedFieldsUsed({ field: watch.field, aggregation: 'count', filters, rateFilters: [] }, fields).length > 0;
}

// ── The check ────────────────────────────────────────────────────────────────

interface CardAt {
  layoutId: string;
  widget: WidgetInstance;
  plan: CardPlan;
}

/** One event is raised once: the same number, group, month and direction. */
function keyOf(f: Finding, fields: MetricFieldRegistry): string {
  const group = f.group && `${f.group.field}=${fields[f.group.field]?.dimension ? dimensionValueKey(f.group.value) : f.group.value}`.slice(0, 500);
  return [f.watch.key, group ?? '', monthKey(f.month), f.verdict.direction].join('|');
}

interface Event {
  finding: Finding;
  /** What it may already be known by. */
  keys: string[];
  watches: Set<string>;
}

/**
 * The events behind the findings. Two cards can count the same people in
 * different ways, such as "leavers" and "Engineering leavers". When they
 * counted exactly the same records it is one event, told by the number that
 * filters least.
 */
function eventsOf(findings: readonly Finding[], fields: MetricFieldRegistry): Event[] {
  const told = findings.filter((f) => !f.echo).sort((a, b) => a.watch.filters.length - b.watch.filters.length || a.verdict.chance - b.verdict.chance);
  const byRecords = new Map<string, Event>();
  const events: Event[] = [];
  for (const finding of told) {
    const { watch, month, verdict, ids } = finding;
    const records = watch.figure !== 'level' && ids.length ? [watch.model, watch.dateField, month, verdict.direction, ...[...ids].sort()].join('|') : null;
    const same = records ? byRecords.get(records) : undefined;
    if (same) {
      same.keys.push(keyOf(finding, fields));
      same.watches.add(watch.key);
      continue;
    }
    const event = { finding, keys: [keyOf(finding, fields)], watches: new Set([watch.key]) };
    events.push(event);
    if (records) byRecords.set(records, event);
  }
  return events.sort((a, b) => a.finding.verdict.chance - b.finding.verdict.chance).slice(0, MAX_EVENTS);
}

/** The cards that show one of these numbers: those about it first, then those broken down the same way. */
function cardsFor(watches: ReadonlySet<string>, group: WatchGroup | null, cards: readonly CardAt[]): AlertCard[] {
  return cards
    .flatMap(({ layoutId, widget, plan }) => {
      const shown = plan.ok ? plan.watches.find((w) => watches.has(w.key)) : undefined;
      if (!plan.ok || !shown) return [];
      return [
        {
          grouped: Boolean(group && plan.groups.includes(group.field)),
          card: { layoutId, widgetId: widget.id, title: widgetLabel(widget), direct: plan.direct, overTime: plan.overTime, mute: plan.direct ? shown.key : plan.muteKeys[0]! },
        },
      ];
    })
    .sort((a, b) => Number(b.card.direct) - Number(a.card.direct) || Number(b.grouped) - Number(a.grouped) || a.card.title.length - b.card.title.length)
    .map((c) => c.card)
    .slice(0, MAX_CARDS);
}

const NUMBER_NAMES: Record<string, string> = { hires: 'People joining', leavers: 'People leaving' };

/** What could not be checked, once for each card of the same name. */
function leftOutOf(cards: readonly CardAt[], problems: ReadonlyMap<string, string>): AlertCheck['leftOut'] {
  const out = new Map<string, { title: string; reason: string }>();
  for (const { widget, plan } of cards) {
    const title = widgetLabel(widget);
    const failed = plan.ok ? plan.watches.flatMap((w) => (problems.has(w.key) ? [{ key: w.key, reason: problems.get(w.key)! }] : [])) : [];
    const all = plan.ok && failed.length === plan.watches.length;
    const reasons = plan.ok ? [...new Set(all ? failed.map((f) => f.reason) : failed.map((f) => `${NUMBER_NAMES[f.key] ?? 'One of its numbers'}: ${f.reason.charAt(0).toLowerCase()}${f.reason.slice(1)}`))] : [plan.reason];
    for (const reason of reasons) out.set(`${title}|${reason}`, { title, reason });
  }
  return [...out.values()];
}

/**
 * Checks every card on every dashboard of one organisation, and brings its
 * alerts up to date: new events are added, known ones get today's figures, and
 * those the data no longer shows are cleared. Safe to run at any time.
 */
export async function checkAlerts(organisationId: string, now = new Date()): Promise<AlertCheck> {
  const [{ timezone, alertSettings }, layouts, registry] = await Promise.all([
    prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { timezone: true, alertSettings: { select: { sensitivity: true } } } }),
    prisma.dashboardLayout.findMany({ where: { organisationId }, select: { id: true, layoutConfig: true }, orderBy: { createdAt: 'asc' } }),
    getMetricFields(organisationId),
  ]);
  const fields = watchFields(registry);
  const today = localDay(timezone, now);
  const limit = 1 / ALERT_SENSITIVITIES[sensitivityOf(alertSettings?.sensitivity)].oneIn;

  const cards = layouts.flatMap(({ id, layoutConfig }) => ((layoutConfig as unknown as LayoutConfig).widgets ?? []).map((widget): CardAt => ({ layoutId: id, widget, plan: planCard(widget, fields) })));

  // Each number once, by every breakdown a card shows it by, and always by department.
  const requests = new Map<string, { watch: Watch; groups: string[] }>();
  for (const { plan } of cards) {
    if (!plan.ok) continue;
    for (const watch of plan.watches) {
      const department = dimensionFieldFor(watch.model, 'department', fields);
      const request = requests.get(watch.key) ?? { watch, groups: department ? [department] : [] };
      request.groups.push(...plan.groups.filter((g) => !request.groups.includes(g)));
      requests.set(watch.key, request);
    }
  }
  const { findings, problems } = await watchNumbers(organisationId, [...requests.values()], fields, today, limit);

  const dataOf = (finding: Finding, watches: ReadonlySet<string>) => {
    const shownBy = cardsFor(watches, finding.group, cards);
    const own = cardsFor(new Set([finding.watch.key]), finding.group, cards);
    const names = own.filter((c) => c.direct === own[0]?.direct).map((c) => c.title).sort((a, b) => a.length - b.length || a.localeCompare(b));
    return {
      restricted: readsRestricted(finding.watch, finding.group, fields),
      content: wordAlert(finding, names[0] ?? '', limit, fields) as unknown as Prisma.InputJsonValue,
      cards: shownBy as unknown as Prisma.InputJsonValue,
    };
  };

  const known = await prisma.alert.findMany({ where: { organisationId, month: { gte: monthStart(monthOf(today) - WATCHED_MONTHS) } } });
  const handled = new Set<string>();
  for (const { finding, keys, watches } of eventsOf(findings, fields)) {
    const row = known.find((a) => a.key === keys[0]) ?? known.find((a) => keys.includes(a.key));
    const data = { ...dataOf(finding, watches), clearedAt: null };
    if (row) handled.add(row.id);
    const key = row?.key ?? keys[0]!;
    await prisma.alert.upsert({ where: { organisationId_key: { organisationId, key } }, create: { organisationId, key, month: monthStart(finding.month), createdAt: now, ...data }, update: data });
  }

  const standing = new Map(findings.map((f) => [keyOf(f, fields), f]));
  for (const row of known) {
    if (handled.has(row.id)) continue;
    const { watch, group } = row.content as unknown as AlertContent;
    const still = standing.get(row.key);
    if (still) {
      // True as ever, though another alert now tells more of it.
      await prisma.alert.updateMany({ where: { id: row.id }, data: dataOf(still, new Set([still.watch.key])) });
    } else if (!row.clearedAt && !problems.has(watch.key) && requests.has(watch.key) && (!group || requests.get(watch.key)!.groups.includes(group.field))) {
      await prisma.alert.updateMany({ where: { id: row.id }, data: { clearedAt: now } });
    }
  }
  await prisma.alert.deleteMany({ where: { organisationId, month: { lt: monthStart(monthOf(today) - KEEP_MONTHS) } } });

  const check: AlertCheck = {
    cards: cards.length,
    followed: cards.filter(({ plan }) => plan.ok && plan.watches.some((w) => !problems.has(w.key))).length,
    leftOut: leftOutOf(cards, problems),
  };
  const lastCheck = check as unknown as Prisma.InputJsonValue;
  await prisma.alertSettings.upsert({
    where: { organisationId },
    create: { organisationId, nextCheckAt: nextDailyTime(timezone, ALERT_HOUR, now), lastCheckedAt: now, lastCheck },
    update: { lastCheckedAt: now, lastCheck },
  });
  return check;
}

/**
 * The organisations whose nightly check is due, each claimed by moving its
 * next check on first, so that no check runs twice. One that was never checked
 * is due at once.
 */
export async function claimDueChecks(now = new Date()): Promise<string[]> {
  const due = await prisma.organisation.findMany({
    where: { OR: [{ alertSettings: null }, { alertSettings: { nextCheckAt: { lte: now } } }] },
    select: { id: true, timezone: true, alertSettings: { select: { nextCheckAt: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const claimed: string[] = [];
  for (const { id, timezone, alertSettings } of due) {
    const nextCheckAt = nextDailyTime(timezone, ALERT_HOUR, now);
    const { count } = alertSettings
      ? await prisma.alertSettings.updateMany({ where: { organisationId: id, nextCheckAt: alertSettings.nextCheckAt }, data: { nextCheckAt } })
      : await prisma.alertSettings.createMany({ data: [{ organisationId: id, nextCheckAt }], skipDuplicates: true });
    if (count) claimed.push(id);
  }
  return claimed;
}

// ── One person's alerts ──────────────────────────────────────────────────────

export interface AlertPerson {
  id: string;
  organisationId: string;
  role: Role;
}

export interface AlertView {
  id: string;
  title: string;
  detail: string;
  why: string;
  source: string;
  format: AlertContent['format'];
  direction: AlertContent['direction'];
  months: AlertContent['months'];
  group: WatchGroup | null;
  raisedAt: string;
  /** It came since this person last looked. */
  isNew: boolean;
  /** A later check no longer found it. */
  cleared: boolean;
  muted: boolean;
  /** What muting it mutes, in words. Empty when every card about it is gone. */
  mutes: string[];
  /** The dashboard filter that shows only its group. */
  filter: { key: string; value: string } | null;
  /**
   * The cards that still show it: those on dashboards in this person's own
   * list, or else those on a colleague's, with that person's name.
   */
  cards: Array<AlertCard & { dashboard: string; owner: string | null }>;
}

export interface AlertsPageView {
  alerts: AlertView[];
  sensitivity: AlertSensitivity;
  emails: boolean;
  mutes: Array<{ key: string; label: string }>;
  lastCheckedAt: string | null;
  lastCheck: AlertCheck | null;
}

const contentOf = (row: Pick<Alert, 'content'>) => row.content as unknown as AlertContent;
const cardsOf = (row: Pick<Alert, 'cards'>) => row.cards as unknown as AlertCard[];

/** The cards that are about an alert. Those it only shows through count when there is no other. */
const cardsAbout = (cards: readonly AlertCard[]) => (cards.some((c) => c.direct) ? cards.filter((c) => c.direct) : cards);

/** An alert is muted for someone once every card about it is. */
export function isMuted(cards: readonly AlertCard[], muted: ReadonlySet<string>): boolean {
  const about = cardsAbout(cards);
  return about.length > 0 && about.every((c) => muted.has(c.mute));
}

/** What muting an alert mutes: each number once, by name. */
const mutesOf = (cards: readonly AlertCard[]) => [...new Map(cardsAbout(cards).map((c) => [c.mute, named(c.mute, c.title)])).values()];
const labelsOf = (mutes: ReadonlyArray<{ label: string }>) => [...new Set(mutes.map((m) => m.label))];

const membershipWhere = (person: Pick<AlertPerson, 'id' | 'organisationId'>) => ({ userId_organisationId: { userId: person.id, organisationId: person.organisationId } });

async function membershipOf(person: AlertPerson) {
  return prisma.membership.findUnique({
    where: membershipWhere(person),
    select: { id: true, alertsSeenAt: true, alertsEmailedAt: true, alertMutes: { select: { key: true, label: true }, orderBy: { label: 'asc' } } },
  });
}

/** Alerts on restricted fields stay with Owners and Admins, also when the field was restricted only later. */
const maySee = (row: Alert, role: Role, fields: MetricFieldRegistry) => canManage(role) || !(row.restricted || readsRestricted(contentOf(row).watch, contentOf(row).group, fields));

/**
 * The organisation's alerts as one person sees them, newest first. One that
 * was cleared is left out, unless it is the one they came for (`open`).
 */
export async function listAlerts(person: AlertPerson, open?: string): Promise<AlertsPageView> {
  const { organisationId } = person;
  const [membership, settings, rows, layouts, registry] = await Promise.all([
    membershipOf(person),
    prisma.alertSettings.findUnique({ where: { organisationId } }),
    prisma.alert.findMany({ where: { organisationId, OR: [{ clearedAt: null }, ...(open ? [{ id: open }] : [])] }, orderBy: [{ createdAt: 'desc' }, { month: 'desc' }], take: LIST_LIMIT }),
    prisma.dashboardLayout.findMany({
      where: { organisationId },
      select: { id: true, name: true, isDefault: true, createdByUserId: true, layoutConfig: true, createdBy: { select: { name: true, email: true } } },
    }),
    getMetricFields(organisationId),
  ]);
  const fields = watchFields(registry);
  const muted = new Set(membership?.alertMutes.map((m) => m.key));
  const dashboards = new Map(layouts.map((l) => [l.id, { ...l, cards: new Set(((l.layoutConfig as unknown as LayoutConfig).widgets ?? []).map((w) => w.id)) }]));
  // The same list as beside a dashboard: a Viewer's holds all of them, anyone else's their own, or the shared ones.
  const own = layouts.filter((l) => person.role === 'VIEWER' || l.createdByUserId === person.id);
  const listed = new Set((own.length ? own : layouts.filter((l) => l.isDefault)).map((l) => l.id));

  const alerts = rows
    .filter((row) => maySee(row, person.role, fields))
    .map((row): AlertView => {
      const { title, detail, why, source, format, direction, months, group } = contentOf(row);
      // A card may have been removed since the last check.
      const standing = cardsOf(row).filter((c) => dashboards.get(c.layoutId)?.cards.has(c.widgetId));
      const mine = standing.filter((c) => listed.has(c.layoutId));
      const key = group && filterKeyFor(group.field, fields);
      return {
        ...{ id: row.id, title, detail, why, source, format, direction, months, group },
        raisedAt: row.createdAt.toISOString(),
        isNew: !membership?.alertsSeenAt || row.createdAt > membership.alertsSeenAt,
        cleared: row.clearedAt !== null,
        muted: isMuted(cardsOf(row), muted),
        mutes: labelsOf(mutesOf(cardsOf(row))),
        filter: key ? { key, value: group!.value } : null,
        cards: (mine.length ? mine : standing).map((c) => {
          const { name, createdBy } = dashboards.get(c.layoutId)!;
          return { ...c, dashboard: name, owner: mine.length ? null : createdBy.name || createdBy.email };
        }),
      };
    });
  return {
    alerts,
    sensitivity: sensitivityOf(settings?.sensitivity),
    emails: Boolean(membership?.alertsEmailedAt),
    mutes: membership?.alertMutes ?? [],
    lastCheckedAt: settings?.lastCheckedAt?.toISOString() ?? null,
    lastCheck: (settings?.lastCheck as unknown as AlertCheck | null) ?? null,
  };
}

/** How many alerts came since this person last looked, without the ones they muted. */
export async function countNewAlerts(person: AlertPerson): Promise<number> {
  const membership = await membershipOf(person);
  if (!membership) return 0;
  const rows = await prisma.alert.findMany({
    where: {
      organisationId: person.organisationId,
      clearedAt: null,
      ...(membership.alertsSeenAt ? { createdAt: { gt: membership.alertsSeenAt } } : {}),
      ...(canManage(person.role) ? {} : { restricted: false }),
    },
    select: { cards: true },
    take: LIST_LIMIT,
  });
  const muted = new Set(membership.alertMutes.map((m) => m.key));
  return rows.filter((row) => !isMuted(cardsOf(row), muted)).length;
}

/** Everything raised up to `at` is old news to this person. */
export async function markAlertsSeen(person: AlertPerson, at = new Date()): Promise<void> {
  await prisma.membership.updateMany({ where: { userId: person.id, organisationId: person.organisationId }, data: { alertsSeenAt: at } });
}

/** Turns this person's emails about new alerts on or off. Alerts that are already there are not sent. */
export async function setAlertEmails(person: AlertPerson, on: boolean, now = new Date()): Promise<boolean> {
  const { count } = await prisma.membership.updateMany({
    where: { userId: person.id, organisationId: person.organisationId, ...(on ? { alertsEmailedAt: null } : {}) },
    data: { alertsEmailedAt: on ? now : null },
  });
  return count > 0 || (await membershipOf(person)) !== null;
}

/** Sets how unusual a month must be, for the whole organisation, and checks again at once. */
export async function setAlertSensitivity(organisationId: string, sensitivity: AlertSensitivity, now = new Date()): Promise<AlertCheck> {
  const { timezone } = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { timezone: true } });
  await prisma.alertSettings.upsert({
    where: { organisationId },
    create: { organisationId, sensitivity, nextCheckAt: nextDailyTime(timezone, ALERT_HOUR, now) },
    update: { sensitivity },
  });
  return checkAlerts(organisationId, now);
}

// ── Muting ───────────────────────────────────────────────────────────────────

type CardInput = Pick<WidgetInstance, 'widgetType' | 'config'>;
function named(key: string, title: string): { key: string; label: string } {
  return { key, label: (NUMBER_NAMES[key] ?? title).slice(0, 200) };
}

async function setMutes(person: AlertPerson, mutes: Array<{ key: string; label: string }>, muted: boolean): Promise<string[]> {
  const membership = await membershipOf(person);
  if (!membership) throw new VersionError('You no longer belong to this organisation.', 404);
  if (muted) await prisma.alertMute.createMany({ data: mutes.map((m) => ({ membershipId: membership.id, ...m })), skipDuplicates: true });
  else await prisma.alertMute.deleteMany({ where: { membershipId: membership.id, key: { in: mutes.map((m) => m.key) } } });
  return labelsOf(mutes);
}

/** Mutes what a card shows for this person, or brings it back. Returns what that is, in words. Works before the card is saved. */
export async function muteCard(person: AlertPerson, card: CardInput, muted: boolean): Promise<string[]> {
  const plan = planCard(card, watchFields(await getMetricFields(person.organisationId)));
  if (!plan.ok) throw new VersionError(`No alerts can come from this card. ${plan.reason}`, 409);
  return setMutes(person, plan.muteKeys.map((key) => named(key, widgetLabel(card))), muted);
}

/** Mutes the number an alert is about. */
export async function muteAlert(person: AlertPerson, id: string, muted: boolean): Promise<string[]> {
  return setMutes(person, mutesOf(cardsOf(await visibleAlert(person, id))), muted);
}

/** Brings one muted number back. */
export async function unmute(person: AlertPerson, key: string): Promise<void> {
  await prisma.alertMute.deleteMany({ where: { key, membership: { userId: person.id, organisationId: person.organisationId } } });
}

/** Whether each card can raise alerts, and whether this person muted it. */
export async function alertStates(person: AlertPerson, cards: ReadonlyArray<CardInput & { id: string }>): Promise<Record<string, 'on' | 'muted' | 'never'>> {
  const [membership, registry] = await Promise.all([membershipOf(person), getMetricFields(person.organisationId)]);
  const fields = watchFields(registry);
  const muted = new Set(membership?.alertMutes.map((m) => m.key));
  return Object.fromEntries(
    cards.map((card) => {
      const plan = planCard(card, fields);
      return [card.id, !membership || !plan.ok ? 'never' : plan.muteKeys.every((k) => muted.has(k)) ? 'muted' : 'on'];
    }),
  );
}

// ── One alert ────────────────────────────────────────────────────────────────

async function visibleAlert(person: AlertPerson, id: string): Promise<Alert> {
  const row = await prisma.alert.findFirst({ where: { id, organisationId: person.organisationId } });
  if (!row || !maySee(row, person.role, watchFields(await getMetricFields(person.organisationId)))) throw new VersionError('Not found.', 404);
  return row;
}

/** The records an alert counted, as they are now, with names. For Owners and Admins only: the caller checks. */
export async function alertRecords(organisationId: string, id: string, now = new Date()): Promise<{ total: number; rows: FoundRecord[] }> {
  const [row, organisation, registry] = await Promise.all([
    prisma.alert.findFirst({ where: { id, organisationId } }),
    prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { timezone: true } }),
    getMetricFields(organisationId),
  ]);
  if (!row) throw new VersionError('Not found.', 404);
  const fields = watchFields(registry);
  const { watch, group } = contentOf(row);
  if ([...fieldsWatched(watch), ...(group ? [group.field] : [])].some((key) => !fields[key])) throw new VersionError('A field this alert used is no longer there, so its records cannot be listed.', 409);
  return recordsBehind(organisationId, { watch, group, month: monthOf(row.month) }, fields, localDay(organisation.timezone, now));
}

/** The organisation an alert belongs to, when it is another one this person may see it in (an agency's clients). */
export async function findAlertElsewhere(userId: string, id: string): Promise<{ organisationId: string; name: string } | null> {
  const mine = { memberships: { some: { userId } } };
  const managed = { memberships: { some: { userId, role: { in: ['OWNER', 'ADMIN'] as Role[] } } } };
  const row = await prisma.alert.findFirst({
    where: { id, OR: [{ restricted: false, organisation: mine }, { organisation: managed }] },
    select: { organisation: { select: { id: true, name: true } } },
  });
  return row ? { organisationId: row.organisation.id, name: row.organisation.name } : null;
}

// ── Emails ───────────────────────────────────────────────────────────────────

export interface AlertEmail {
  membershipId: string;
  to: string;
  organisationName: string;
  alerts: Array<Pick<AlertContent, 'title' | 'detail'> & { id: string }>;
  /** How many more there are than the email holds. */
  more: number;
  /** When the newest of them was raised: what to pass to alertsEmailed. */
  upTo: Date;
}

/** What each person who asked for emails has not been told yet, and has not seen in Koora either. */
export async function alertEmails(organisationId: string, now = new Date()): Promise<AlertEmail[]> {
  const people = await prisma.membership.findMany({
    where: { organisationId, alertsEmailedAt: { not: null } },
    select: { id: true, role: true, alertsSeenAt: true, alertsEmailedAt: true, user: { select: { email: true } }, organisation: { select: { name: true } }, alertMutes: { select: { key: true } } },
  });
  if (!people.length) return [];
  const [rows, registry] = await Promise.all([
    prisma.alert.findMany({ where: { organisationId, clearedAt: null, createdAt: { gt: new Date(now.getTime() - EMAIL_DAYS * DAY_MS), lte: now } }, orderBy: [{ month: 'desc' }, { createdAt: 'desc' }] }),
    getMetricFields(organisationId),
  ]);
  const fields = watchFields(registry);
  return people.flatMap((p) => {
    const since = Math.max(p.alertsEmailedAt!.getTime(), p.alertsSeenAt?.getTime() ?? 0);
    const muted = new Set(p.alertMutes.map((m) => m.key));
    const mine = rows.filter((row) => row.createdAt.getTime() > since && maySee(row, p.role, fields) && !isMuted(cardsOf(row), muted));
    if (!mine.length) return [];
    return [
      {
        membershipId: p.id,
        to: p.user.email,
        organisationName: p.organisation.name,
        alerts: mine.slice(0, ALERT_EMAIL_LIMIT).map((row) => ({ id: row.id, title: contentOf(row).title, detail: contentOf(row).detail })),
        more: Math.max(0, mine.length - ALERT_EMAIL_LIMIT),
        upTo: new Date(Math.max(...mine.map((row) => row.createdAt.getTime()))),
      },
    ];
  });
}

/** Remembers that an email went out. Someone who turned them off in the meantime stays off. */
export async function alertsEmailed(email: Pick<AlertEmail, 'membershipId' | 'upTo'>): Promise<void> {
  await prisma.membership.updateMany({ where: { id: email.membershipId, alertsEmailedAt: { not: null } }, data: { alertsEmailedAt: email.upTo } });
}
