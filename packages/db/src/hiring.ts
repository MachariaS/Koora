// Hiring data from a spreadsheet, file or API (K3): jobs, applications and
// offers, imported into the tables the hiring cards read. Nothing here knows a
// particular sheet: the import type and the column for each field are
// suggested from the headers, and the user can change both.

import { Prisma, type PrismaClient, type ApplicationStatus, type OfferStatus, type PipelineRoleStatus } from '@prisma/client';
import {
  buildAttributes,
  customKeyFor,
  ensureFieldDefinitions,
  inferCustomType,
  recordEnumValues,
  sensitiveCategoryOf,
  type CustomEntity,
} from './customFields';

export const HIRING_KINDS = ['jobs', 'applications', 'offers'] as const;
export type HiringKind = (typeof HIRING_KINDS)[number];

export function isHiringKind(v: unknown): v is HiringKind {
  return typeof v === 'string' && (HIRING_KINDS as readonly string[]).includes(v);
}

export interface HiringField {
  key: string;
  label: string;
  hint?: string;
  required?: boolean;
  /** Headers that suggest this field, tried in order. */
  patterns: RegExp[];
}

const ID = String.raw`\s*(id|no\.?|number|#|ref(erence)?|code)`;

/** The fields of each import type. The first is always the row's own ID. */
export const HIRING_FIELDS: Record<HiringKind, HiringField[]> = {
  jobs: [
    { key: 'externalId', label: 'Job ID', required: true, hint: 'Applications point to their job by this ID.', patterns: [new RegExp(`^(job|role|requisition|req|position|vacancy|opening)${ID}$`, 'i'), /^id$/i] },
    { key: 'title', label: 'Job title', required: true, patterns: [/^(job|role|position|vacancy)?\s*(title|name)$/i, /^(job|role|position)$/i] },
    { key: 'department', label: 'Department', patterns: [/^(department|dept|team|division|function)(\s*name)?$/i] },
    { key: 'status', label: 'Status', hint: 'Open, filled, on hold or closed. Without it, a job with a closing date counts as filled.', patterns: [/^(job|role)?\s*status$/i, /^state$/i] },
    { key: 'openings', label: 'Positions', hint: 'How many people the job hires. One when left out.', patterns: [/^(head\s*count|openings?|positions?|vacancies|seats|number of (hires|positions|openings))$/i] },
    { key: 'openedAt', label: 'Opened on', patterns: [/^(opened|open|created|posted|start(ed)?)\s*(date|on|at)?$/i, /^date\s*(opened|posted|created)$/i] },
    { key: 'closedAt', label: 'Filled or closed on', hint: 'Time to fill runs from the opening date to this one, for filled jobs.', patterns: [/^(closed|filled|close|fill|end(ed)?)\s*(date|on|at)?$/i, /^date\s*(closed|filled)$/i] },
    { key: 'hiringManager', label: 'Hiring manager', hint: 'An employee ID, email or name.', patterns: [/^hiring\s*manager(\s*(id|email|name))?$/i] },
  ],
  applications: [
    { key: 'externalId', label: 'Application ID', required: true, hint: 'Offers point to their application by this ID.', patterns: [new RegExp(`^(application|applicant|submission)${ID}$`, 'i'), /^id$/i] },
    { key: 'job', label: 'Job ID', required: true, hint: 'The job the application is for, as its ID appears in the jobs import.', patterns: [new RegExp(`^(job|role|requisition|req|position|vacancy|opening)${ID}$`, 'i')] },
    { key: 'candidate', label: 'Candidate ID', patterns: [new RegExp(`^(candidate|applicant|person)${ID}$`, 'i')] },
    { key: 'stage', label: 'Stage', hint: 'Where it is in the pipeline: applied, screen, interview and so on.', patterns: [/^(current\s*)?(stage|step|phase)$/i, /^pipeline\s*stage$/i] },
    { key: 'status', label: 'Status', hint: 'Active, hired, rejected or withdrawn.', patterns: [/^(application\s*)?(status|outcome|result)$/i] },
    { key: 'appliedAt', label: 'Applied on', patterns: [/^(applied|application|submitted|created)\s*(date|on|at)?$/i, /^date\s*(applied|submitted)$/i] },
    { key: 'decidedAt', label: 'Hired or rejected on', patterns: [/^(hired|rejected|decision|decided|closed|outcome)\s*(date|on|at)$/i, /^last\s*(activity|updated?)\s*(date|on|at)?$/i] },
    { key: 'source', label: 'Source', patterns: [/^(source|channel|candidate\s*source|referral\s*source)$/i] },
  ],
  offers: [
    { key: 'externalId', label: 'Offer ID', required: true, patterns: [new RegExp(`^offer${ID}$`, 'i'), /^id$/i] },
    { key: 'application', label: 'Application ID', required: true, hint: 'The application the offer was made on, as its ID appears in the applications import.', patterns: [new RegExp(`^(application|applicant|submission)${ID}$`, 'i')] },
    { key: 'status', label: 'Status', required: true, hint: 'Accepted, declined, pending, expired or withdrawn.', patterns: [/^(offer\s*)?(status|outcome|result|response)$/i] },
    { key: 'sentAt', label: 'Made on', required: true, hint: 'Offer acceptance counts offers by this date.', patterns: [/^(sent|made|extended|offer(ed)?|issued|created)\s*(date|on|at)?$/i, /^date\s*(sent|made|extended|offered)$/i, /^offer\s*date$/i] },
    { key: 'respondedAt', label: 'Answered on', patterns: [/^(response|responded|answered|accepted|declined|decision|reply)\s*(date|on|at)?$/i, /^date\s*(responded|answered)$/i] },
  ],
};

/** The table each import type fills, for its custom fields. */
const ENTITY: Record<HiringKind, CustomEntity> = { jobs: 'pipelineRole', applications: 'application', offers: 'offer' };

/** What the user chose on the import page, saved on the import run and reused by every sync. */
export interface HiringTarget {
  kind: HiringKind;
  /** Field key → the column that holds it. */
  columns: Record<string, string>;
}

// ── Suggestions ──────────────────────────────────────────────────────────────

/** The hiring import type the headers look like, or null. Only a starting choice. */
export function suggestHiringKind(headers: string[]): HiringKind | null {
  const has = (re: RegExp) => headers.some((h) => re.test(h.trim()));
  const is = (kind: HiringKind) => has(HIRING_FIELDS[kind][0]!.patterns[0]!);
  if (is('offers')) return 'offers';
  if (is('applications') && has(HIRING_FIELDS.applications[1]!.patterns[0]!)) return 'applications';
  if (is('jobs') && has(/title|name/i) && !has(/candidate|applicant/i)) return 'jobs';
  return null;
}

/** The column suggested for each field: the first unused header that looks like it. */
export function suggestHiringColumns(kind: HiringKind, headers: string[]): Record<string, string> {
  const used = new Set<string>();
  const out: Record<string, string> = {};
  for (const field of HIRING_FIELDS[kind]) {
    for (const re of field.patterns) {
      const header = headers.find((h) => !used.has(h) && re.test(h.trim()));
      if (header) {
        out[field.key] = header;
        used.add(header);
        break;
      }
    }
  }
  return out;
}

/** The required fields a target leaves without a column. */
export function missingHiringFields(target: HiringTarget, headers?: string[]): HiringField[] {
  return HIRING_FIELDS[target.kind].filter((f) => {
    const column = target.columns[f.key];
    return f.required && (!column || (headers !== undefined && !headers.includes(column)));
  });
}

// ── Values ───────────────────────────────────────────────────────────────────

type Cell = string | number | boolean | null | undefined | Date;

function text(v: Cell): string | undefined {
  if (v == null) return undefined;
  const s = (v instanceof Date ? v.toISOString() : String(v)).trim();
  return s || undefined;
}

/** A date as a sheet, file or API writes it. Spreadsheet serial numbers too. */
export function hiringDate(v: Cell): Date | undefined {
  if (v == null || v === '') return undefined;
  if (v instanceof Date) return isNaN(v.getTime()) ? undefined : v;
  if (typeof v === 'number') {
    // Days since 30 Dec 1899, as spreadsheets count them.
    if (v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000);
    return undefined;
  }
  const s = String(v).trim();
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (ymd) return new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
}

function whole(v: Cell): number | undefined {
  const s = text(v);
  if (!s) return undefined;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

class RowError extends Error {}

/** A job's status by what it means, whatever the words. */
export function jobStatusOf(v: string | undefined, closed: boolean): PipelineRoleStatus {
  if (!v) return closed ? 'FILLED' : 'OPEN';
  const s = v.toLowerCase();
  if (/fill|hired|complete/.test(s)) return 'FILLED';
  if (/hold|pause|frozen|freeze|suspend/.test(s)) return 'ON_HOLD';
  if (/cancel|close|withdraw|abandon|archiv|inactive|lost|reject/.test(s)) return 'CLOSED';
  if (/open|active|live|draft|new|approved|sourcing|interview|progress|published/.test(s)) return 'OPEN';
  throw new RowError(`Status "${v}" is not one Koora knows for a job. Use open, filled, on hold or closed.`);
}

export function applicationStatusOf(v: string | undefined, stage: string | undefined): ApplicationStatus {
  const s = (v ?? '').toLowerCase();
  if (/hired|accept|placed/.test(s)) return 'HIRED';
  if (/reject|declin|unsuccess|not\s*selected|disqualif|archiv|fail/.test(s)) return 'REJECTED';
  if (/withdr|drop|cancel|abandon|no\s*show/.test(s)) return 'WITHDRAWN';
  if (!v && stage && /^hired$/i.test(stage.trim())) return 'HIRED';
  return 'ACTIVE';
}

export function offerStatusOf(v: string | undefined): OfferStatus {
  const s = (v ?? '').toLowerCase();
  if (!s) throw new RowError('The offer has no status.');
  if (/accept|signed|hired/.test(s)) return 'ACCEPTED';
  if (/declin|reject|turned|refus/.test(s)) return 'DECLINED';
  if (/rescind|withdr|cancel|revok|retract|pulled/.test(s)) return 'RESCINDED';
  if (/expir|laps|no\s*(response|answer)|timed?\s*out/.test(s)) return 'EXPIRED';
  if (/pend|sent|extend|open|out|await|wait|draft|made|negotiat/.test(s)) return 'PENDING';
  throw new RowError(`Status "${v}" is not one Koora knows for an offer. Use accepted, declined, pending, expired or withdrawn.`);
}

// ── Import ───────────────────────────────────────────────────────────────────

export interface HiringImportResult {
  rowsTotal: number;
  rowsImported: number;
  errors: { row: number; error: string }[];
  /** Rows of this source no longer in the data, removed because every row went in. */
  removed: number;
}

/** The rows of an organisation's table, by external ID; the most recently changed wins a tie. */
async function byExternalId(
  find: () => Promise<{ id: string; externalId: string | null }[]>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const r of await find()) if (r.externalId && !out.has(r.externalId)) out.set(r.externalId, r.id);
  return out;
}

/**
 * Imports jobs, applications or offers. Each row is matched by its own ID within
 * this source, so a second sync updates rows instead of adding them. An
 * application finds its job, and an offer its application, by the ID the user
 * mapped, among every source of the organisation. When every row went in, rows
 * of this source missing from the data are removed: the data is the record.
 */
export async function importHiringRows(
  prisma: PrismaClient,
  params: {
    organisationId: string;
    dataSourceId: string;
    target: HiringTarget;
    rows: Record<string, Cell>[];
  },
): Promise<HiringImportResult> {
  const { organisationId, dataSourceId, target, rows } = params;
  const col = (row: Record<string, Cell>, key: string): Cell => {
    const c = target.columns[key];
    return c ? row[c] : undefined;
  };

  // Columns the user did not map are kept as custom fields, as other imports keep them.
  const mapped = new Set(Object.values(target.columns));
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const entity = ENTITY[target.kind];
  const customColumns = await ensureFieldDefinitions(prisma, {
    organisationId,
    entity,
    dataSourceId,
    mappings: headers
      .filter((h) => !mapped.has(h) && !sensitiveCategoryOf(h))
      .map((h) => ({
        sourceField: h,
        canonicalField: `custom:${customKeyFor(h)}`,
        customLabel: null,
        customType: inferCustomType(rows.slice(0, 50).map((r) => {
          const v = r[h];
          return v instanceof Date ? v.toISOString() : typeof v === 'boolean' ? String(v) : v;
        })),
        sensitiveCategory: null,
      })),
  });
  const customValues: Array<Record<string, string | number> | undefined> = [];
  const attributesOf = (row: Record<string, Cell>) => {
    if (!customColumns.length) return {};
    const a = buildAttributes(row, customColumns);
    customValues.push(a);
    return { attributes: a ?? Prisma.DbNull };
  };

  const errors: HiringImportResult['errors'] = [];
  const seen = new Set<string>();
  let rowsImported = 0;

  const jobs = target.kind === 'applications'
    ? await byExternalId(() => prisma.pipelineRole.findMany({ where: { organisationId }, select: { id: true, externalId: true }, orderBy: { updatedAt: 'desc' } }))
    : null;
  const applications = target.kind === 'offers'
    ? await byExternalId(() => prisma.application.findMany({ where: { pipelineRole: { organisationId } }, select: { id: true, externalId: true }, orderBy: { updatedAt: 'desc' } }))
    : null;
  const people = target.kind === 'jobs' && target.columns.hiringManager
    ? await prisma.employee.findMany({ where: { organisationId }, select: { id: true, externalId: true, email: true, fullName: true } })
    : [];
  const managerOf = (v: string | undefined): string | null => {
    if (!v) return null;
    const k = v.toLowerCase();
    const hit = people.find((p) => p.externalId?.toLowerCase() === k) ?? people.find((p) => p.email?.toLowerCase() === k) ?? people.find((p) => p.fullName.toLowerCase() === k);
    return hit?.id ?? null;
  };

  // Blank lines at the end of a sheet are not rows.
  const filled = rows.flatMap((row, i) => (Object.values(row).every((v) => v == null || v === '') ? [] : [{ row, line: i + 2 }]));

  for (const { row, line } of filled) {
    try {
      const externalId = text(col(row, 'externalId'));
      const idLabel = HIRING_FIELDS[target.kind][0]!.label;
      if (!externalId) throw new RowError(`Missing ${idLabel}.`);
      if (seen.has(externalId)) throw new RowError(`${idLabel} ${externalId} appears more than once.`);
      seen.add(externalId);
      const key = { dataSourceId_externalId: { dataSourceId, externalId } };

      if (target.kind === 'jobs') {
        const title = text(col(row, 'title'));
        if (!title) throw new RowError('Missing job title.');
        const closedAt = hiringDate(col(row, 'closedAt'));
        const status = jobStatusOf(text(col(row, 'status')), Boolean(closedAt));
        const data = {
          title,
          department: text(col(row, 'department')) ?? null,
          status,
          openings: target.columns.openings ? (whole(col(row, 'openings')) ?? 1) : 1,
          openedAt: hiringDate(col(row, 'openedAt')) ?? null,
          // Only a filled job counts toward time to fill.
          filledAt: status === 'FILLED' ? (closedAt ?? null) : null,
          hiringManagerId: managerOf(text(col(row, 'hiringManager'))),
          ...attributesOf(row),
        };
        await prisma.pipelineRole.upsert({ where: key, create: { organisationId, dataSourceId, externalId, ...data }, update: data });
      } else if (target.kind === 'applications') {
        const jobId = text(col(row, 'job'));
        if (!jobId) throw new RowError('Missing job ID.');
        const pipelineRoleId = jobs!.get(jobId);
        if (!pipelineRoleId) throw new RowError(`Job ${jobId} is not in Koora yet. Import jobs first.`);
        const stage = text(col(row, 'stage'));
        const status = applicationStatusOf(text(col(row, 'status')), stage);
        const decidedAt = hiringDate(col(row, 'decidedAt')) ?? null;
        const data = {
          pipelineRoleId,
          candidateExternalId: text(col(row, 'candidate')) ?? null,
          stage: stage ?? (status === 'HIRED' ? 'Hired' : 'Applied'),
          status,
          appliedAt: hiringDate(col(row, 'appliedAt')) ?? null,
          hiredAt: status === 'HIRED' ? decidedAt : null,
          rejectedAt: status === 'REJECTED' ? decidedAt : null,
          source: text(col(row, 'source')) ?? null,
          ...attributesOf(row),
        };
        await prisma.application.upsert({ where: key, create: { dataSourceId, externalId, ...data }, update: data });
      } else {
        const applicationRef = text(col(row, 'application'));
        if (!applicationRef) throw new RowError('Missing application ID.');
        const applicationId = applications!.get(applicationRef);
        if (!applicationId) throw new RowError(`Application ${applicationRef} is not in Koora yet. Import applications first.`);
        const sentAt = hiringDate(col(row, 'sentAt'));
        if (!sentAt) throw new RowError('Missing the date the offer was made.');
        const other = await prisma.offer.findUnique({ where: { applicationId }, select: { dataSourceId: true, externalId: true } });
        if (other && (other.dataSourceId !== dataSourceId || other.externalId !== externalId)) {
          throw new RowError(`Application ${applicationRef} already has an offer${other.externalId ? ` (${other.externalId})` : ''}.`);
        }
        const data = {
          applicationId,
          status: offerStatusOf(text(col(row, 'status'))),
          extendedAt: sentAt,
          respondedAt: hiringDate(col(row, 'respondedAt')) ?? null,
          ...attributesOf(row),
        };
        await prisma.offer.upsert({ where: key, create: { organisationId, dataSourceId, externalId, ...data }, update: data });
      }
      rowsImported++;
    } catch (err) {
      if (!(err instanceof RowError)) throw err;
      errors.push({ row: line, error: err.message });
    }
  }

  await recordEnumValues(prisma, organisationId, entity, customColumns, customValues);

  // Removal only follows a complete read: a row that failed must not lose what it had.
  let removed = 0;
  if (errors.length === 0 && rowsImported > 0) {
    const gone = { dataSourceId, OR: [{ externalId: null }, { externalId: { notIn: [...seen] } }] };
    if (target.kind === 'jobs') removed = (await prisma.pipelineRole.deleteMany({ where: gone })).count;
    if (target.kind === 'applications') removed = (await prisma.application.deleteMany({ where: gone })).count;
    if (target.kind === 'offers') removed = (await prisma.offer.deleteMany({ where: gone })).count;
  }

  return { rowsTotal: filled.length, rowsImported, errors, removed };
}
