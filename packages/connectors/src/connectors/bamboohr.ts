import { Prisma, type DataSource, type EmployeeStatus, type EmploymentType, type PrismaClient } from '@prisma/client';
import { sensitiveCategoryOf } from '@koora/db/src/customFields';
import { employeeMatcherFor, saveEmployeeRow } from '@koora/db/src/employeeMatch';
import type { ConnectorAdapter, ConnectionResult, SyncResult } from '../types';
import { decryptCredentials } from '../lib/credentials';

// BambooHR (F4.4): employees, departments, locations and job history.
// Basic auth with the API key as the username and "x" as the password.
// Koora asks only for the fields below, by name, so pay, identity numbers,
// date of birth, gender, ethnicity, marital status, health and the like are
// never requested; anything else the API sends back is dropped.

export interface BambooHRCredentials {
  subdomain: string;
  apiKey: string;
}

/** The only employee fields Koora asks BambooHR for. */
export const BAMBOOHR_FIELDS = [
  'id',
  'firstName',
  'lastName',
  'preferredName',
  'workEmail',
  'department',
  'division',
  'jobTitle',
  'location',
  'hireDate',
  'terminationDate',
  'status',
  'employmentHistoryStatus',
  'supervisorEId',
] as const;

/** Job history columns kept from the jobInfo table. */
export const BAMBOOHR_JOB_FIELDS = ['date', 'location', 'department', 'division', 'jobTitle', 'reportsTo'] as const;

/**
 * Fields that must never be requested. Checked by the tests against the two
 * lists above, alongside the health, religion and biometric word check.
 */
export const BAMBOOHR_BLOCKED_FIELDS = [
  'ssn', 'sin', 'nin', 'nationalId', 'dateOfBirth', 'age', 'gender', 'genderIdentity', 'pronouns', 'ethnicity',
  'maritalStatus', 'payRate', 'payType', 'payPer', 'paySchedule', 'bonusAmount', 'commissionAmount', 'homeEmail',
  'homePhone', 'mobilePhone', 'address1', 'address2', 'city', 'zipcode', 'eeo', 'veteranStatus', 'disability',
  'religion', 'citizenship', 'nationality', 'passportNumber', 'driversLicense', 'bankAccount',
];

type BHEmployee = Partial<Record<(typeof BAMBOOHR_FIELDS)[number], string | null>>;
type BHJobRow = Partial<Record<(typeof BAMBOOHR_JOB_FIELDS)[number], string | null>>;

const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function bambooBaseUrl(subdomain: string): string {
  if (!SUBDOMAIN.test(subdomain)) throw new Error('Invalid BambooHR subdomain.');
  return `https://api.bamboohr.com/api/gateway.php/${subdomain}/v1`;
}

function headers(apiKey: string): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${apiKey}:x`).toString('base64')}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

async function call<T>(creds: BambooHRCredentials, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${bambooBaseUrl(creds.subdomain)}/${path}`, { ...init, headers: headers(creds.apiKey) });
  if (!res.ok) {
    // The body can echo the request; keep only the status.
    throw new Error(`BambooHR API error ${res.status}`);
  }
  return (await res.json()) as T;
}

function fetchDirectory(creds: BambooHRCredentials, fields: readonly string[]) {
  return call<{ employees?: BHEmployee[] }>(creds, 'reports/custom?format=JSON&onlyCurrent=false', {
    method: 'POST',
    body: JSON.stringify({ title: 'Koora sync', fields }),
  });
}

function pick<K extends string>(row: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, string | null>> {
  const out: Partial<Record<K, string | null>> = {};
  for (const k of keys) {
    const v = row[k];
    if (typeof v === 'string' || v === null) out[k] = v;
    else if (typeof v === 'number') out[k] = String(v);
  }
  return out;
}

const text = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/** BambooHR writes an empty date as 0000-00-00. */
export function bambooDate(v: string | null | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v) || v.startsWith('0000')) return null;
  const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function mapStatus(v: string | null | undefined): EmployeeStatus {
  return v?.toLowerCase() === 'inactive' ? 'INACTIVE' : 'ACTIVE';
}

function mapEmploymentType(v: string | null | undefined): EmploymentType | null {
  const s = (v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.startsWith('fulltime')) return 'FULL_TIME';
  if (s.startsWith('parttime')) return 'PART_TIME';
  if (s.includes('contract')) return 'CONTRACTOR';
  if (s.includes('intern')) return 'INTERN';
  return null;
}

export const bamboohrConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    const given = credentials as BambooHRCredentials;
    const creds = { subdomain: (given.subdomain ?? '').trim().toLowerCase(), apiKey: given.apiKey };
    if (!SUBDOMAIN.test(creds.subdomain)) return { success: false, error: 'Enter your BambooHR subdomain, the part before .bamboohr.com.' };
    const ok = await bamboohrConnector.testConnection(creds);
    if (!ok) return { success: false, error: 'BambooHR did not accept that subdomain and API key.' };
    return { success: true, credentials: creds };
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    try {
      await fetchDirectory(credentials as BambooHRCredentials, ['id']);
      return true;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    const creds = decryptCredentials<BambooHRCredentials>(dataSource.credentials, dataSource.organisationId);
    const errors: string[] = [];
    let rowsSynced = 0;
    let rowsFailed = 0;

    const report = await fetchDirectory(creds, BAMBOOHR_FIELDS);
    const people = (report.employees ?? []).map((e) => pick(e as Record<string, unknown>, BAMBOOHR_FIELDS));

    const matcher = await employeeMatcherFor(prisma, dataSource.id);
    const idFor = new Map<string, string>();

    for (const p of people) {
      const externalId = text(p.id);
      const first = text(p.preferredName) ?? text(p.firstName);
      const fullName = [first, text(p.lastName)].filter(Boolean).join(' ');
      if (!externalId || !fullName) {
        rowsFailed++;
        errors.push(`Employee ${externalId ?? '(no id)'}: missing name, skipped`);
        continue;
      }
      try {
        await saveEmployeeRow(prisma, matcher, {
          organisationId: dataSource.organisationId,
          dataSourceId: dataSource.id,
          externalId,
          fullName,
          email: text(p.workEmail),
          department: text(p.department),
          jobTitle: text(p.jobTitle),
          location: text(p.location),
          startDate: bambooDate(p.hireDate),
          endDate: bambooDate(p.terminationDate),
          status: mapStatus(p.status),
          employmentType: mapEmploymentType(p.employmentHistoryStatus),
        });
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Employee ${externalId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Managers, once everyone exists.
    const saved = await prisma.employee.findMany({
      where: { dataSourceId: dataSource.id, externalId: { not: null } },
      select: { id: true, externalId: true },
    });
    for (const e of saved) idFor.set(e.externalId!, e.id);
    for (const p of people) {
      const own = idFor.get(text(p.id) ?? '');
      if (!own) continue;
      const manager = idFor.get(text(p.supervisorEId) ?? '') ?? null;
      await prisma.employee.update({ where: { id: own }, data: { managerId: manager === own ? null : manager } });
    }

    // Job history: rows changed since the last sync (all of it the first time).
    const since = (dataSource.lastSyncedAt ?? new Date('2000-01-01T00:00:00Z')).toISOString().replace(/\.\d{3}Z$/, 'Z');
    try {
      const changed = await call<{ employees?: Record<string, { rows?: Record<string, unknown>[] }> }>(
        creds,
        `employees/changed/tables/jobInfo?since=${encodeURIComponent(since)}`,
      );
      for (const [externalId, entry] of Object.entries(changed.employees ?? {})) {
        const id = idFor.get(externalId);
        if (!id || !entry.rows) continue;
        const jobHistory = entry.rows
          .map((r) => pick(r, BAMBOOHR_JOB_FIELDS) as BHJobRow)
          .filter((r) => bambooDate(r.date))
          .map((r) => ({
            date: r.date!.slice(0, 10),
            jobTitle: text(r.jobTitle),
            department: text(r.department),
            division: text(r.division),
            location: text(r.location),
          }))
          .sort((a, b) => a.date.localeCompare(b.date));
        // BambooHR sends each changed person's whole table, so it replaces what was kept.
        const current = await prisma.employee.findUnique({ where: { id }, select: { metadata: true } });
        const rest = current?.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata) ? current.metadata : {};
        await prisma.employee.update({
          where: { id },
          data: { metadata: { ...rest, jobHistory } as Prisma.InputJsonValue },
        });
      }
    } catch (err) {
      errors.push(`Job history: ${err instanceof Error ? err.message : String(err)}`);
    }

    return { rowsSynced, rowsFailed, errors };
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // API-key based: nothing to revoke on BambooHR's side.
  },
};

/** True when a field name is on the blocked list or in a sensitive category. */
export function isBlockedBambooField(field: string): boolean {
  const norm = field.toLowerCase();
  return BAMBOOHR_BLOCKED_FIELDS.some((b) => b.toLowerCase() === norm) || sensitiveCategoryOf(field) !== null;
}
