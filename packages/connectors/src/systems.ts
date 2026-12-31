// The HR systems the "Connect your HR system" search knows (F12) and how each
// is connected. Plain data, so the browser can read it. A system without a way
// to connect is offered as "Request this system".

import { HR_TEMPLATES } from './templates';

export type SystemConnector = 'BAMBOOHR' | 'GREENHOUSE' | 'GOOGLE_SHEETS' | 'AIRTABLE' | 'CSV';

export interface HrSystem {
  name: string;
  /** Other words people search by. */
  also?: string;
  /** A connector of its own. */
  connector?: SystemConnector;
  /** A template of the JSON API connector. */
  template?: string;
}

const SYSTEMS: readonly HrSystem[] = [
  { name: 'ADP Workforce Now', also: 'adp payroll' },
  { name: 'Airtable', connector: 'AIRTABLE' },
  { name: 'BambooHR', also: 'bamboo', connector: 'BAMBOOHR' },
  { name: 'BrighterMonday' },
  { name: 'Deel' },
  { name: 'Excel', also: 'xlsx csv spreadsheet file upload', connector: 'CSV' },
  { name: 'Factorial' },
  { name: 'Google Sheets', also: 'spreadsheet gsheet', connector: 'GOOGLE_SHEETS' },
  { name: 'Greenhouse', also: 'ats hiring recruitment', connector: 'GREENHOUSE' },
  { name: 'Gusto' },
  { name: 'HiBob', also: 'bob' },
  { name: 'Lever', also: 'ats hiring recruitment' },
  { name: 'Microsoft Dynamics 365 HR' },
  { name: 'Odoo' },
  { name: 'Oracle HCM Cloud', also: 'fusion peoplesoft' },
  { name: 'PaySpace' },
  { name: 'Personio' },
  { name: 'QuickBooks Payroll', also: 'intuit' },
  { name: 'Rippling' },
  { name: 'Sage HR', also: 'sage people cakehr' },
  { name: 'SAP SuccessFactors', also: 'sap' },
  { name: 'SeamlessHR', also: 'seamless', template: 'seamlesshr' },
  { name: 'Workable', also: 'ats hiring recruitment' },
  { name: 'Workday' },
  { name: 'Workpay', also: 'payroll kenya' },
  { name: 'Zoho People', also: 'zoho' },
];

/** How a system is connected today, or 'request' when it cannot be yet. */
export function connectionOf(system: HrSystem, templates = HR_TEMPLATES): { type: 'connector'; kind: SystemConnector } | { type: 'template'; id: string } | { type: 'request' } {
  if (system.connector) return { type: 'connector', kind: system.connector };
  if (system.template && templates.some((t) => t.id === system.template && t.live)) return { type: 'template', id: system.template };
  return { type: 'request' };
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Systems matching the search, those that connect now first. Everything for an empty search. */
export function searchSystems(query: string, templates = HR_TEMPLATES): HrSystem[] {
  const q = plain(query);
  return SYSTEMS.filter((s) => !q || plain(s.name).includes(q) || (s.also ?? '').split(' ').some((word) => word.startsWith(q))).sort(
    (a, b) => Number(connectionOf(a, templates).type === 'request') - Number(connectionOf(b, templates).type === 'request') || a.name.localeCompare(b.name),
  );
}
