import { dimensionValueKey, prisma, READ_FIELDS, unreadValuesOf, type ReadField } from '@koora/db';

// ── Data quality (F2.8) ──────────────────────────────────────────────────────
// Problems in an organisation's data that make its numbers wrong: people with
// no start date (left out of headcount), the same person twice, values an
// import could not map, rows that failed to import and sources that stopped
// syncing. Each issue says how to fix it. This is for the organisation's own
// users in the app; it lists names, so it is never given to the AI.

/** How many affected rows each issue lists; the count covers all of them. */
export const QUALITY_ROW_LIMIT = 50;
const SYNCABLE = ['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE'] as const;
const DAY_MS = 86_400_000;
/** A source is stale once it has gone this long without a successful sync. */
const STALE_AFTER_DAYS = { DAILY: 2, WEEKLY: 8, MANUAL: 30 } as const;
const FAILED_IMPORT_DAYS = 90;

export type QualityIssueKind = 'missing_start_date' | 'duplicate_employee' | 'unmapped_value' | 'failed_import_rows' | 'stale_source';

export interface QualityRow {
  /** Employee, data source or import run id, by issue kind. */
  id: string;
  label: string;
  detail: string;
  /** App path that shows or fixes this row, if there is one. */
  link: string | null;
}

export interface QualityIssue {
  kind: QualityIssueKind;
  title: string;
  /** Why it matters for the numbers. */
  impact: string;
  /** What to do about it. */
  fix: string;
  count: number;
  rows: QualityRow[];
}

export interface QualityReport {
  checkedAt: string;
  employees: number;
  issues: QualityIssue[];
}

interface EmployeeRow {
  id: string;
  fullName: string;
  email: string | null;
  startDate: Date | null;
  employmentType: string | null;
  metadata: unknown;
  dataSourceId: string | null;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const day = (d: Date) => d.toISOString().slice(0, 10);

function issue(kind: QualityIssueKind, title: string, impact: string, fix: string, rows: QualityRow[]): QualityIssue {
  return { kind, title, impact, fix, count: rows.length, rows: rows.slice(0, QUALITY_ROW_LIMIT) };
}

function sourceName(sources: Map<string, { name: string }>, id: string | null): string {
  return id ? (sources.get(id)?.name ?? 'a removed source') : 'added by hand';
}

/** Missing start dates: the person is left out of headcount, hires and tenure. */
function missingStartDates(employees: EmployeeRow[], sources: Map<string, { name: string }>): QualityIssue {
  const rows = employees
    .filter((e) => !e.startDate)
    .map((e) => ({ id: e.id, label: e.fullName, detail: `From ${sourceName(sources, e.dataSourceId)}`, link: null }));
  return issue(
    'missing_start_date',
    'Missing start dates',
    'People without a start date are left out of headcount, hires and tenure.',
    'Set the start date here, or fill it in at the source and sync again.',
    rows,
  );
}

/** The same person more than once: same email, or same name when neither record has an email. */
function duplicates(employees: EmployeeRow[], sources: Map<string, { name: string }>): QualityIssue {
  const groups = new Map<string, EmployeeRow[]>();
  for (const e of employees) {
    const key = e.email?.trim() ? `email:${norm(e.email)}` : `name:${norm(e.fullName)}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const rows: QualityRow[] = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const by = key.startsWith('email:') ? 'this email' : 'this name and no email';
    for (const e of group) {
      rows.push({
        id: e.id,
        label: e.fullName,
        detail: `${group.length} records with ${by} · from ${sourceName(sources, e.dataSourceId)}`,
        link: '/data-sources',
      });
    }
  }
  return issue(
    'duplicate_employee',
    'Possible duplicate people',
    'Each copy is counted, so headcount and every rate built on it come out too high.',
    'Remove the extra record at its source (often a second source or a re-upload with new IDs), then sync or import again.',
    rows,
  );
}

const FIELD_LABELS: Record<ReadField, string> = { employmentType: 'Employment type', status: 'Status' };
const KNOWN_VALUES: Record<ReadField, string> = {
  employmentType: 'Koora reads full-time, part-time, contractor and intern, in any spelling',
  status: 'Koora reads active, inactive and on leave, so they count as active for now',
};
const peopleCount = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Values the import could not map: columns nobody mapped, and employment types and statuses it could not read. */
function unmapped(
  employees: EmployeeRow[],
  sources: Map<string, { name: string; kind: string; mappings: Array<{ sourceField: string; canonicalField: string; confirmedByUser: boolean }> }>,
): QualityIssue {
  const rows: QualityRow[] = [];
  for (const [id, source] of sources) {
    // A column proposed as a custom field still waits on the user, like an empty one.
    const open = source.mappings
      .filter((m) => !m.confirmedByUser && (!m.canonicalField || m.canonicalField.startsWith('custom:')))
      .map((m) => m.sourceField);
    if (open.length) {
      rows.push({
        id,
        label: source.name,
        detail: `${open.length} column${open.length === 1 ? '' : 's'} not mapped yet: ${open.slice(0, 5).join(', ')}${open.length > 5 ? '…' : ''}`,
        link: '/data-sources',
      });
    }
  }
  // One row per value, not per person: one fix at the source covers everyone who has it.
  const unread = new Map<string, { sourceId: string | null; field: ReadField; value: string; people: number }>();
  const blankTypes = new Map<string, number>();
  for (const e of employees) {
    const values = unreadValuesOf(e.metadata);
    for (const field of READ_FIELDS) {
      const value = values[field];
      if (!value) continue;
      const key = `${e.dataSourceId}:${field}:${dimensionValueKey(value) || value}`;
      const seen = unread.get(key);
      if (seen) seen.people++;
      else unread.set(key, { sourceId: e.dataSourceId, field, value, people: 1 });
    }
    const source = e.dataSourceId ? sources.get(e.dataSourceId) : undefined;
    if (!e.employmentType && !values.employmentType && source?.mappings.some((m) => m.confirmedByUser && m.canonicalField === 'employmentType')) {
      blankTypes.set(e.dataSourceId!, (blankTypes.get(e.dataSourceId!) ?? 0) + 1);
    }
  }
  for (const [key, u] of [...unread].sort(([, a], [, b]) => b.people - a.people)) {
    rows.push({
      id: key,
      label: `“${u.value}”`,
      detail: `${FIELD_LABELS[u.field]} of ${peopleCount(u.people)} in ${sourceName(sources, u.sourceId)}. ${KNOWN_VALUES[u.field]}`,
      link: null,
    });
  }
  for (const [id, people] of blankTypes) {
    rows.push({
      id: `${id}:employmentType:blank`,
      label: sourceName(sources, id),
      detail: `${peopleCount(people)} without an employment type. If the source has one, sync it again; if not, fill it in there`,
      link: '/data-sources',
    });
  }
  return issue(
    'unmapped_value',
    'Unmapped values',
    'Columns that are not mapped are not imported, and values Koora cannot read are left empty, so breakdowns by them are incomplete.',
    'Map the open columns on the data sources page. For a value Koora cannot read, change it at the source to one it knows, then sync or import again.',
    rows,
  );
}

/** Rows that failed in recent imports and syncs. */
async function failedImports(organisationId: string, now: Date): Promise<QualityIssue> {
  const runs = await prisma.importRun.findMany({
    where: {
      dataSource: { organisationId },
      rowsFailed: { gt: 0 },
      createdAt: { gte: new Date(now.getTime() - FAILED_IMPORT_DAYS * DAY_MS) },
    },
    select: { id: true, rowsFailed: true, rowsTotal: true, createdAt: true, dataSourceId: true, dataSource: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  // Only the latest run per source: an older failure fixed by a later run is not news.
  const latest = new Map<string, (typeof runs)[number]>();
  for (const run of runs) if (!latest.has(run.dataSourceId)) latest.set(run.dataSourceId, run);
  const newest = await prisma.importRun.findMany({
    where: { dataSourceId: { in: [...latest.keys()] }, status: { in: ['COMPLETE', 'FAILED'] } },
    select: { id: true, dataSourceId: true },
    orderBy: { createdAt: 'desc' },
    distinct: ['dataSourceId'],
  });
  const current = new Set(newest.map((r) => r.id));
  const rows = [...latest.values()]
    .filter((r) => current.has(r.id))
    .map((r) => ({
      id: r.id,
      label: r.dataSource.name,
      detail: `${r.rowsFailed} of ${r.rowsTotal ?? '?'} rows failed on ${day(r.createdAt)}`,
      link: `/imports/${r.id}`,
    }));
  return issue(
    'failed_import_rows',
    'Rows that failed to import',
    'Failed rows are not in Koora, so they are missing from every number.',
    'Open the import to see each failed row and why, fix them at the source, then import or sync again.',
    rows,
  );
}

/** Sources that are failing, or have gone too long without a successful sync. */
function staleSources(
  sources: Map<string, { name: string; kind: string; status: string; lastSyncedAt: Date | null; lastSyncError: string | null; syncFrequency: string }>,
  now: Date,
): QualityIssue {
  const rows: QualityRow[] = [];
  for (const [id, s] of sources) {
    if (s.status === 'DISCONNECTED') continue;
    const syncable = (SYNCABLE as readonly string[]).includes(s.kind);
    const limit = STALE_AFTER_DAYS[s.syncFrequency as keyof typeof STALE_AFTER_DAYS] ?? STALE_AFTER_DAYS.MANUAL;
    const age = s.lastSyncedAt ? Math.floor((now.getTime() - s.lastSyncedAt.getTime()) / DAY_MS) : null;
    let detail: string | null = null;
    if (s.status === 'ERROR' || s.lastSyncError) {
      detail = `Last sync failed: ${(s.lastSyncError ?? 'see the data sources page').split('\n')[0]!.slice(0, 160)}`;
    } else if (syncable && s.status === 'ACTIVE' && age === null) {
      detail = 'Connected but never synced';
    } else if (syncable && age !== null && age > limit) {
      detail = `Last synced ${age} days ago (${day(s.lastSyncedAt!)})`;
    }
    if (detail) rows.push({ id, label: s.name, detail, link: '/data-sources' });
  }
  return issue(
    'stale_source',
    'Stale sources',
    'Numbers from these sources are out of date.',
    'Sync the source, reconnect it if its access expired, or set a sync schedule so it stays current.',
    rows,
  );
}

/** Every data quality issue in the organisation, most affected rows first. */
export async function getDataQuality(organisationId: string, now: Date = new Date()): Promise<QualityReport> {
  const [employees, sourceRows] = await Promise.all([
    prisma.employee.findMany({
      where: { organisationId },
      select: { id: true, fullName: true, email: true, startDate: true, employmentType: true, metadata: true, dataSourceId: true },
      orderBy: { fullName: 'asc' },
    }),
    prisma.dataSource.findMany({
      where: { organisationId },
      select: {
        id: true,
        name: true,
        kind: true,
        status: true,
        lastSyncedAt: true,
        lastSyncError: true,
        syncFrequency: true,
        fieldMappings: { select: { sourceField: true, canonicalField: true, confirmedByUser: true } },
      },
      orderBy: { name: 'asc' },
    }),
  ]);
  const sources = new Map(sourceRows.map((s) => [s.id, { ...s, mappings: s.fieldMappings }]));

  const issues = [
    missingStartDates(employees, sources),
    duplicates(employees, sources),
    unmapped(employees, sources),
    await failedImports(organisationId, now),
    staleSources(sources, now),
  ];
  return { checkedAt: now.toISOString(), employees: employees.length, issues: issues.sort((a, b) => b.count - a.count) };
}

/**
 * Sets one person's start date (the fix for a missing one). Returns the value
 * it replaced, so the change can be undone. Null when the person is not in
 * the organisation.
 */
export async function setEmployeeStartDate(
  organisationId: string,
  employeeId: string,
  startDate: Date | null,
): Promise<{ id: string; startDate: string | null; previousStartDate: string | null } | null> {
  const employee = await prisma.employee.findFirst({ where: { id: employeeId, organisationId }, select: { id: true, startDate: true } });
  if (!employee) return null;
  const saved = await prisma.employee.update({ where: { id: employee.id }, data: { startDate }, select: { id: true, startDate: true } });
  return {
    id: saved.id,
    startDate: saved.startDate?.toISOString() ?? null,
    previousStartDate: employee.startDate?.toISOString() ?? null,
  };
}
