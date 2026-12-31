// Ready-made templates for HR systems (F12): settings for the JSON API
// connector, so another system is another entry here and no new connector.
// Plain data without imports of code, so the browser can read it too.
//
// A template is written from the system's own documentation, never guessed, and
// stays `live: false` until it has been tried with real keys. Until then the
// system is offered as "Request this system".

import type { RestAuth, RestPagination } from './connectors/restApi';

export interface HrTemplate {
  id: string;
  name: string;
  /** Tried against the system with real keys. */
  live: boolean;
  /** Where its fields and sign-in are documented. */
  docs: string;
  url: string;
  /** What the person enters. Each value goes in the place its `id` names in `auth`. */
  keys: ReadonlyArray<{ id: string; label: string }>;
  /** Says where to find the keys. */
  help: string;
  auth: (keys: Record<string, string>) => RestAuth;
  rowsPath: string;
  pagination: RestPagination;
  /** Koora's field → the system's. Nothing else the system sends is kept. */
  fields: Readonly<Record<string, string>>;
  /** For fields whose values mean something Koora says differently: the system's value → Koora's. */
  values?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export const HR_TEMPLATES: readonly HrTemplate[] = [
  {
    id: 'seamlesshr',
    name: 'SeamlessHR',
    // Needs test keys, which SeamlessHR gives by email (support@seamlesshr.com).
    live: false,
    docs: 'https://docs.seamlesshr.com/reference/fetch-employees',
    // The documentation gives no largest page, so a short page does not mean the last one: Koora reads until an empty one.
    url: 'https://api.seamlesshr.app/v1/employees?limit=100',
    keys: [
      { id: 'x-client-id', label: 'Client ID' },
      { id: 'x-client-secret', label: 'Client secret' },
    ],
    help: 'SeamlessHR gives these to your administrator on request.',
    auth: (keys) => ({ type: 'headers', headers: { 'x-client-id': keys['x-client-id'] ?? '', 'x-client-secret': keys['x-client-secret'] ?? '' } }),
    rowsPath: 'data',
    pagination: { type: 'page', param: 'page', start: 1 },
    fields: {
      externalId: 'staff_id',
      fullName: 'staff_name',
      email: 'staff_email',
      department: 'department',
      jobTitle: 'job_title',
      level: 'grade',
      location: 'branches',
      employmentType: 'contract_type',
      startDate: 'employment_date',
      status: 'exit_status',
    },
    // True once someone has left. The list gives no leaving date.
    values: { exit_status: { false: 'ACTIVE', true: 'INACTIVE' } },
  },
];

export const findTemplate = (id: string | undefined, templates: readonly HrTemplate[] = HR_TEMPLATES): HrTemplate | undefined => templates.find((t) => t.id === id);

/** Only the columns the template names, with their values in Koora's words. */
export function keepTemplateFields(row: Record<string, unknown>, template: HrTemplate): Record<string, unknown> {
  return Object.fromEntries(
    Object.values(template.fields).map((column) => {
      const value = row[column];
      return [column, template.values?.[column]?.[String(value)] ?? value ?? null];
    }),
  );
}

/** Columns no template may name, whatever the system calls them: pay, identity, bank and family details. */
export const BLOCKED_COLUMN =
  /(salary|pay(?!space)|wage|bonus|loan|bank|account|pension|tax|\bpin\b|pin_|national|passport|ssn|birth|\bage\b|\bsex\b|gender|marital|religion|ethnic|origin|next_of_kin|kin\b|address|phone|personal|disab|health|medical|image|photo)/i;
