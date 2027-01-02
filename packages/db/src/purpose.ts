// What an imported dataset holds (F5): performance reviews, pay or leave.
// Koora works it out from the names and types of the columns, a person
// confirms it, and the import, the metric engine and the ready-made cards all
// read the answer from here. Recognising one never looks at a value.
//
// No Prisma import here, only its types, so client code can use these helpers
// through '@koora/db/src/purpose'.

import type { PrismaClient } from '@prisma/client';

export const DATASET_PURPOSES = ['performance', 'pay', 'leave'] as const;
export type DatasetPurpose = (typeof DATASET_PURPOSES)[number];

/** Saved when a person says a dataset is none of these, so it is not offered again. */
export const OTHER_PURPOSE = 'other';

export const PURPOSE_NAMES: Record<DatasetPurpose, string> = { performance: 'Performance reviews', pay: 'Pay', leave: 'Leave' };

export type RoleKey = 'person' | 'rating' | 'period' | 'date' | 'amount' | 'currency' | 'frequency' | 'days' | 'type' | 'status';

/** Which column plays each part, by field key. */
export type RoleColumns = Partial<Record<RoleKey, string>>;

/** What a person confirmed about a dataset, kept in Dataset.roles. */
export interface DatasetRoles {
  columns: RoleColumns;
  /** Performance: a rating up to this counts as low. */
  low?: number;
  /** Pay: the currency, and how often it is paid, that the cards show. */
  currency?: string;
  frequency?: string;
  /** Leave: the statuses of leave that counts as taken. */
  taken?: string[];
}

export interface RoleDefinition {
  key: RoleKey;
  label: string;
  types: readonly string[];
  required?: true;
}

const TEXT = ['string', 'enum'] as const;
const NAMES = ['string', 'enum', 'number'] as const;

export const PURPOSE_ROLES: Record<DatasetPurpose, readonly RoleDefinition[]> = {
  performance: [
    { key: 'person', label: 'Who was reviewed', types: NAMES, required: true },
    { key: 'rating', label: 'Rating', types: ['number'], required: true },
    { key: 'period', label: 'Review period', types: NAMES },
    { key: 'date', label: 'Review date', types: ['date'] },
  ],
  pay: [
    { key: 'person', label: 'Who is paid', types: NAMES, required: true },
    { key: 'amount', label: 'Pay', types: ['number'], required: true },
    { key: 'currency', label: 'Currency', types: TEXT },
    { key: 'frequency', label: 'How often it is paid', types: TEXT },
    { key: 'date', label: 'When it took effect', types: ['date'] },
  ],
  leave: [
    { key: 'person', label: 'Who took it', types: NAMES, required: true },
    { key: 'days', label: 'Days', types: ['number'], required: true },
    { key: 'date', label: 'First day', types: ['date'], required: true },
    { key: 'type', label: 'Kind of leave', types: TEXT },
    { key: 'status', label: 'Status', types: TEXT },
  ],
};

export interface PurposeColumn {
  key: string;
  label: string;
  /** string, number, date or enum */
  type: string;
}

// ── Recognising one ──────────────────────────────────────────────────────────

/** "reviewDate" and "REVIEW_DATE" as "review date", so one pattern fits every way of writing a header. */
const plain = (text: string): string =>
  text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim().toLowerCase();

interface Clue {
  /** Best first: an earlier pattern beats an earlier column. */
  want: readonly RegExp[];
  not?: RegExp;
}

/** The person a row is about, never the one who reviewed, approved or recorded it. */
const PERSON: Clue = {
  want: [
    /\b(employee|staff|worker|colleague|personnel|payroll|emp)\b.*\b(id|no|number|code)\b/,
    /\b(employee|staff|worker|colleague|team member|person|emp)\b/,
    /\bemail\b/,
    /\bname\b/,
  ],
  not: /\b(review(er|ed by)|manager|supervisor|approve[rd]|approved by|interview\w*|assessor|rater|created|requested by|recorded|candidates?|applicants?|applications?|count|total|number of|type|status|category|department|dept|group|company)\b/,
};

const CLUES: Record<DatasetPurpose, Partial<Record<RoleKey, Clue>>> = {
  performance: {
    person: PERSON,
    rating: {
      want: [/\b(overall|final|calibrated)\b.*\b(rating|score)\b/, /\brating\b/, /\b(performance|appraisal|review|evaluation)\b.*\bscore\b/, /\bscore\b/],
      not: /\b(self|peer|goals?|potential|label|description|max|maximum|out of|weight|previous|last)\b/,
    },
    period: { want: [/\b(cycle|round|season)\b/, /\b(review|appraisal|performance|evaluation) (period|year|quarter|half)\b/, /\b(period|quarter|half|year)\b/] },
    date: { want: [/\b(review|appraisal|evaluation|completed|submitted)\b/, /\bdate\b/], not: /\b(start|hire|birth|due|next)\b/ },
  },
  pay: {
    person: PERSON,
    amount: {
      want: [/\b(base|basic)\b.*\b(salary|pay)\b|\bsalary\b/, /\bgross\b/, /\b(pay|wages?|compensation|ctc|remuneration|earnings)\b/, /\bamount\b/],
      not: /\b(bonus|tax|deductions?|net|allowances?|overtime|commission|increase|change|rise|percent|pct|previous|old|band|grade|range|min|max|midpoint|ratio|id|no|days)\b|%/,
    },
    currency: { want: [/\b(currency|ccy)\b/] },
    frequency: { want: [/\bfrequency\b/, /\b(pay|salary) (period|basis|cycle|interval)\b/, /\b(basis|interval)\b/] },
    date: { want: [/\beffective\b/, /\b(start|from|since|valid)\b/, /\b(date|month|period)\b/], not: /\b(end|to|until|created|birth|hire|review)\b/ },
  },
  leave: {
    person: PERSON,
    days: {
      want: [/\bdays? (taken|used|off|absent|away)\b|\bleave days\b/, /\b(number|no|total) (of )?(working )?days\b/, /\bdays?\b/, /\bduration\b/],
      not: /\b(remaining|balance|entitle\w*|accru\w*|allow\w*|carried|left|notice|first|last|start|end)\b/,
    },
    date: { want: [/\b(start|from|begin|begins|first)\b/, /\bdate\b/], not: /\b(end|to|until|return|last|request\w*|applied|approv\w*|created|submitted|hire|birth)\b/ },
    type: { want: [/\b(leave|absence|time off|off)\b.*\b(type|kind|category|reason)\b/, /\b(type|kind|category|reason)\b/] },
    status: { want: [/\bstatus\b/, /\b(approval|decision|outcome)\b/] },
  },
};

/** Words that say what a whole dataset is about, in its name or in any column. */
const ABOUT: Record<DatasetPurpose, RegExp> = {
  performance: /\b(performance|apprais\w*|reviews?|evaluations?|ratings?)\b/,
  pay: /\b(compensation|comp|salar(y|ies)|pay|payroll|wages?|remuneration|ctc)\b/,
  leave: /\b(leaves?|time off|absences?|vacations?|pto|holidays?)\b/,
};

/** Datasets that look alike but are not: an interview has a score, and an expense claim has an amount. */
const NOT_ABOUT: Record<DatasetPurpose, RegExp> = {
  performance: /\b(interviews?|candidates?|applicants?|surveys?|engagement|vendors?|suppliers?|customers?|training|courses?)\b/,
  pay: /\b(expenses?|claims?|invoices?|budgets?|purchases?|loans?|advances?|bonus(es)?|commissions?|offers?|bands?|benefits?)\b/,
  leave: /\b(balances?|entitlements?|accruals?|polic(y|ies))\b/,
};

/** The column that says what the dataset measures. When its own name settles it, nothing else has to. */
const MEASURE: Record<DatasetPurpose, { role: RoleKey; plain: RegExp }> = {
  performance: { role: 'rating', plain: /\brating\b/ },
  pay: { role: 'amount', plain: /\b(salary|pay|wages?|compensation|ctc|remuneration)\b/ },
  leave: { role: 'days', plain: /\bleave days\b|\bdays? (off|absent)\b/ },
};

/** The best column for each part. One column never plays two. */
export function guessRoles(purpose: DatasetPurpose, columns: readonly PurposeColumn[]): RoleColumns {
  const out: RoleColumns = {};
  const used = new Set<string>();
  for (const role of PURPOSE_ROLES[purpose]) {
    const clue = CLUES[purpose][role.key];
    const usable = columns.filter((c) => role.types.includes(c.type) && !used.has(c.key) && !clue?.not?.test(plain(c.label)));
    const found = clue?.want.flatMap((want) => usable.find((c) => want.test(plain(c.label))) ?? [])[0];
    if (!found) continue;
    used.add(found.key);
    out[role.key] = found.key;
  }
  return out;
}

const complete = (purpose: DatasetPurpose, roles: RoleColumns): boolean => PURPOSE_ROLES[purpose].every((r) => !r.required || roles[r.key]);

/** What a dataset holds, from its name and its columns' names, or null when it is none of these. */
export function recognisePurpose(name: string, columns: readonly PurposeColumn[]): { purpose: DatasetPurpose; columns: RoleColumns } | null {
  const title = plain(name);
  for (const purpose of DATASET_PURPOSES) {
    if (NOT_ABOUT[purpose].test(title)) continue;
    const roles = guessRoles(purpose, columns);
    if (!complete(purpose, roles)) continue;
    const { role, plain: plainly } = MEASURE[purpose];
    const measured = plain(columns.find((c) => c.key === roles[role])!.label);
    const about = (text: string) => ABOUT[purpose].test(text);
    if (plainly.test(measured) || about(title) || columns.some((c) => about(plain(c.label)))) return { purpose, columns: roles };
  }
  return null;
}

/** A header that names someone, in a dataset about anything: "Staff no", "Full name" or "Candidate ID", but not "Clinic name". */
const NAMES_SOMEONE = [
  /\b(employee|staff|worker|colleague|personnel|payroll|emp|team member|person|candidate|applicant|nominee|patient|complainant|participant|attendee|trainee|learner)\b/,
  /\be ?mail\b/,
  /^((full|first|last|given|family|legal|preferred) )?name$|\bsurname\b/,
];
const NAMES_NOBODY = /\b(count|total|number of|no of|type|status|category|department|dept|group|company|manager|supervisor|review(er|ed by)|approve[rd]|created|recorded|satisfaction|score|cost)\b/;

/** The column that says who each record is about, or null when the records are not about people. */
export function personColumn(columns: readonly PurposeColumn[]): string | null {
  const usable = columns.filter((c) => (NAMES as readonly string[]).includes(c.type) && !NAMES_NOBODY.test(plain(c.label)));
  return NAMES_SOMEONE.flatMap((named) => usable.find((c) => named.test(plain(c.label))) ?? [])[0]?.key ?? null;
}

// ── Reading what was saved ───────────────────────────────────────────────────

export interface PurposedDataset {
  purpose: DatasetPurpose;
  roles: DatasetRoles;
  /** False while it is only Koora's guess. */
  confirmed: boolean;
}

export const isDatasetPurpose = (value: unknown): value is DatasetPurpose => (DATASET_PURPOSES as readonly unknown[]).includes(value);

/** The saved answer, or Koora's guess until there is one. A column that is gone, or has changed type, plays no part. */
export function purposeOf(
  dataset: { name: string; purpose?: string | null; roles?: unknown },
  columns: readonly PurposeColumn[],
): PurposedDataset | null {
  if (dataset.purpose === OTHER_PURPOSE) return null;
  if (!isDatasetPurpose(dataset.purpose)) {
    const guess = recognisePurpose(dataset.name, columns);
    return guess && { purpose: guess.purpose, roles: { columns: guess.columns }, confirmed: false };
  }
  const purpose = dataset.purpose;
  const saved = (dataset.roles && typeof dataset.roles === 'object' ? dataset.roles : {}) as Partial<DatasetRoles>;
  const kept: RoleColumns = {};
  for (const role of PURPOSE_ROLES[purpose]) {
    const key = saved.columns?.[role.key];
    if (key && columns.some((c) => c.key === key && role.types.includes(c.type))) kept[role.key] = key;
  }
  return complete(purpose, kept) ? { purpose, roles: { ...saved, columns: kept }, confirmed: true } : null;
}

/**
 * The columns that say how one person is rated or paid: in a pay dataset every
 * number, in a performance dataset every number and every text that is a
 * rating. Averages of them are shown only for enough people.
 */
export function personalColumns(purpose: DatasetPurpose, roles: RoleColumns, columns: readonly PurposeColumn[]): string[] {
  if (purpose === 'leave') return [];
  const named = purpose === 'performance' ? /\b(rating|score)\b/ : null;
  return columns
    .filter((c) => c.key !== roles.person && c.key !== roles.period && (c.type === 'number' || (c.type !== 'date' && named?.test(plain(c.label)))))
    .map((c) => c.key);
}

/**
 * Keeps the amounts of a pay dataset to Owners and Admins, and returns the
 * columns it closed. Columns in `known` stay as they are: someone may have
 * opened them.
 */
export async function restrictPay(
  prisma: PrismaClient,
  dataset: { organisationId: string; key: string; name: string; purpose: string | null; roles: unknown },
  known: ReadonlySet<string> = new Set(),
): Promise<Array<{ id: string; label: string }>> {
  const defs = await prisma.fieldDefinition.findMany({ where: { organisationId: dataset.organisationId, entity: dataset.key } });
  const about = purposeOf(dataset, defs);
  if (about?.purpose !== 'pay') return [];
  const personal = new Set(personalColumns('pay', about.roles.columns, defs));
  const open = defs.filter((d) => personal.has(d.key) && !d.restricted && !known.has(d.key));
  if (open.length) await prisma.fieldDefinition.updateMany({ where: { id: { in: open.map((d) => d.id) } }, data: { restricted: true } });
  return open.map(({ id, label }) => ({ id, label }));
}

// ── The choices that go with the columns ─────────────────────────────────────

/** What a dataset's columns hold, as far as the choices need it: the values of short lists, most rows first, and the highest number. */
export interface ColumnContents {
  values: Record<string, Array<{ value: string; rows: number }>>;
  highest: Record<string, number>;
}

const TAKEN = /\b(approved|taken|completed?|confirmed|used)\b/i;
const NOT_TAKEN = /\b(not|un\w+|reject\w*|declin\w*|denied|cancel\w*|withdrawn|pending|draft|requested|submitted|await\w*)\b/i;

/** A sensible start for each choice, which the person can change. */
export function usualChoices(purpose: DatasetPurpose, columns: RoleColumns, contents: ColumnContents): Omit<DatasetRoles, 'columns'> {
  const valuesOf = (role: RoleKey) => contents.values[columns[role] ?? '']?.map((v) => v.value) ?? [];
  if (purpose === 'performance') {
    const highest = contents.highest[columns.rating ?? ''];
    return highest === undefined ? {} : { low: usualLowRating(highest) };
  }
  if (purpose === 'pay') {
    const [currency, frequency] = [valuesOf('currency')[0], valuesOf('frequency')[0]];
    return { ...(currency ? { currency } : {}), ...(frequency ? { frequency } : {}) };
  }
  const open = valuesOf('status').filter((v) => !NOT_TAKEN.test(v));
  const taken = open.filter((v) => TAKEN.test(v));
  return open.length ? { taken: taken.length ? taken : open } : {};
}

// ── Review periods and ratings ───────────────────────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The year a period's name gives, and the month it ends in: "2025 H1" and "Mid-year 2025" are both June. */
function periodEnd(name: string): [year: number, month: number] | null {
  const text = name.toLowerCase();
  const year = text.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/)?.[0] ?? text.match(/\bfy ?'?(\d{2})\b/)?.[1];
  if (!year) return null;
  const part = (pattern: RegExp, months: number) => Number(text.match(pattern)?.[1] ?? 0) * months;
  const month =
    part(/(?<![a-z])h([12])(?!\d)/, 6) ||
    part(/(?<![a-z])q([1-4])(?!\d)/, 3) ||
    MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(text)) + 1 ||
    (/\bmid\b/.test(text) ? 6 : 12);
  return [Number(year) + (year.length === 2 ? 2000 : 0), month];
}

/** Whether a period's name says when it was: "2025 H1" does and "Cycle 3" does not. */
export const hasYear = (name: string): boolean => periodEnd(name) !== null;

/** Orders the names of periods from oldest to newest, however they are written. */
export function comparePeriods(a: string, b: string): number {
  const [x, y] = [periodEnd(a), periodEnd(b)];
  return (x && y ? x[0] - y[0] || x[1] - y[1] : 0) || a.localeCompare(b, undefined, { numeric: true });
}

/** Where low ratings end unless someone says otherwise: 2 of 5, 4 of 10. `highest` is the highest rating given. */
export function usualLowRating(highest: number): number {
  const scale = [5, 10, 100].find((s) => highest <= s) ?? highest;
  return highest <= 4 ? 1 : Math.floor(scale * 0.4);
}
