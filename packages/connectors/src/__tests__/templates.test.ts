import { describe, expect, it, vi } from 'vitest';
import { sensitiveCategoryOf } from '@koora/db/src/customFields';
import { readRestPages, type RestApiCredentials, type RestDeps } from '../connectors/restApi';
import { connectionOf, searchSystems } from '../systems';
import { BLOCKED_COLUMN, HR_TEMPLATES, findTemplate } from '../templates';

const CANONICAL = ['externalId', 'fullName', 'email', 'department', 'jobTitle', 'level', 'location', 'employmentType', 'status', 'startDate', 'endDate', 'managerId'];

/** One record as SeamlessHR documents it, with the private fields filled in. */
const person = (n: number, exit = false) => ({
  staff_id: `EMP${n}`, staff_name: `Person ${n}`, staff_email: `p${n}@example.com`, staff_phone: '0700', date_of_birth: '1990-01-01', sex: 'F',
  marital_status: 'Single', employment_date: '2024-02-01', department: 'Finance', job_title: 'Analyst', grade: 'G4', branches: 'Nairobi',
  religion: 'SECRET-RELIGION', bank_name: 'SECRET-BANK', account_number: '123', residential_address: 'SECRET-ADDRESS', pension_details: { rsa: 'SECRET-PENSION' },
  next_of_kin: [{ name: 'SECRET-KIN' }], gross_salary: 999_111, net_salary: 888_222, contract_type: 'Permanent', exit_status: exit,
});

function seamless(pages: unknown[][]) {
  const template = findTemplate('seamlesshr')!;
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const deps: RestDeps = {
    get: vi.fn(async (url: URL, headers: Record<string, string>) => {
      calls.push({ url: new URL(url), headers });
      return { status: 200, headers: {}, body: JSON.stringify({ status: 200, message: '', data: pages[Number(url.searchParams.get('page')) - 1] ?? [] }) };
    }),
    wait: vi.fn(async () => {}),
  };
  const creds: RestApiCredentials = {
    url: template.url, auth: template.auth({ 'x-client-id': 'id', 'x-client-secret': 'shh' }), rowsPath: template.rowsPath, pagination: template.pagination, template: template.id,
  };
  return { creds, deps, calls };
}

describe('every template', () => {
  for (const t of HR_TEMPLATES) {
    it(`${t.name} reads only known, safe columns`, () => {
      expect(t.url.startsWith('https://')).toBe(true);
      expect(Object.keys(t.fields).filter((f) => !CANONICAL.includes(f))).toEqual([]);
      expect(Object.keys(t.fields)).toEqual(expect.arrayContaining(['externalId', 'fullName']));
      for (const column of Object.values(t.fields)) {
        expect(BLOCKED_COLUMN.test(column), column).toBe(false);
        expect(sensitiveCategoryOf(column), column).toBeNull();
      }
    });
  }

  it('would catch the private columns SeamlessHR sends', () => {
    for (const c of ['religion', 'bank_name', 'account_number', 'gross_salary', 'pin_numbers', 'next_of_kin', 'date_of_birth', 'pension_details', 'sex', 'residential_address']) {
      expect(BLOCKED_COLUMN.test(c), c).toBe(true);
    }
  });
});

describe('SeamlessHR', () => {
  it('signs in with both keys and drops everything private before it can be stored', async () => {
    const { creds, deps, calls } = seamless([[person(1), person(2, true)]]);
    const rows = await readRestPages(creds, null, deps);
    expect(calls[0]!.headers).toMatchObject({ 'x-client-id': 'id', 'x-client-secret': 'shh' });
    expect(calls[0]!.url.searchParams.get('limit')).toBe('100');
    expect(rows.map((r) => [r.staff_id, r.exit_status])).toEqual([['EMP1', 'ACTIVE'], ['EMP2', 'INACTIVE']]);
    expect(Object.keys(rows[0]!).sort()).toEqual(Object.values(findTemplate('seamlesshr')!.fields).sort());
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|999111|888222|1990/);
  });

  it('reads on past a short page until an empty one', async () => {
    const { creds, deps } = seamless([[person(1), person(2)], [person(3)], [person(4)]]);
    expect(await readRestPages(creds, null, deps)).toHaveLength(4);
  });

  it('reads nothing when its template is gone', async () => {
    const { creds, deps, calls } = seamless([[person(1)]]);
    await expect(readRestPages({ ...creds, template: 'gone' }, null, deps)).rejects.toThrow('no longer has the settings');
    expect(calls).toHaveLength(0);
  });
});

describe('the search', () => {
  it('finds systems however they are typed, those that connect first', () => {
    expect(searchSystems('bamboo hr').map((s) => s.name)).toEqual(['BambooHR']);
    expect(searchSystems('sap')[0]!.name).toBe('SAP SuccessFactors');
    expect(searchSystems('nothing like this')).toEqual([]);
    expect(connectionOf(searchSystems('')[0]!).type).toBe('connector');
  });

  it('offers a template only once it is live', () => {
    const system = searchSystems('seamless')[0]!;
    const live = HR_TEMPLATES.map((t) => ({ ...t, live: true }));
    expect(connectionOf(system, HR_TEMPLATES.map((t) => ({ ...t, live: false })))).toEqual({ type: 'request' });
    expect(connectionOf(system, live)).toEqual({ type: 'template', id: 'seamlesshr' });
  });
});
