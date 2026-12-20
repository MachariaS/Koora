import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics, ai, create } = vi.hoisted(() => {
  const create = vi.fn();
  return {
    db: { user: { findUnique: vi.fn() }, employee: { findMany: vi.fn() } },
    analytics: { getMetricFields: vi.fn(), findRecords: vi.fn() },
    ai: { getAIClient: vi.fn(() => ({ client: { chat: { completions: { create } } }, provider: { name: 'groq', defaultModel: 'm' } })), logPrompt: vi.fn() },
    create,
  };
});
const authed = vi.hoisted(() => ({ userId: 'clerk_1' as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => authed }));
vi.mock('@/lib/ai/privacy', () => ({
  createOrgRedactor: async () => ({
    redact: (t: string) => t.replaceAll('Jane Doe', 'PERSON_1'),
    restore: (t: string) => t.replaceAll('PERSON_1', 'Jane Doe'),
  }),
}));
vi.mock('@platform/ai', async () => ({ ...(await vi.importActual<object>('@platform/ai')), ...ai }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/customFields')),
  ...(await vi.importActual<object>('@koora/db/src/datasets')),
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/analytics', async () => ({ ...(await vi.importActual<object>('@koora/analytics')), ...analytics }));

import { METRIC_FIELDS, RecordQueryError } from '@koora/analytics';
import { POST } from '../route';

const ask = (question: unknown) =>
  POST(new NextRequest('http://localhost/api/data-quality/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) }));
const says = (...replies: string[]) => replies.forEach((content) => create.mockResolvedValueOnce({ choices: [{ message: { content } }] }));
const QUERY = '{"entity":"employee","match":"all","conditions":[{"field":"employee.startDate","operator":"is_null"}],"duplicatesOf":null}';
const sent = () => JSON.stringify(create.mock.calls.map((c) => c[0].messages));

beforeEach(() => {
  vi.clearAllMocks();
  create.mockReset();
  authed.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  const attr = { model: 'employee', column: null, type: 'enum', aggregations: [], groupable: true, filterable: true };
  analytics.getMetricFields.mockResolvedValue({
    ...METRIC_FIELDS,
    'employee.attr.team': { ...attr, label: 'Team', attribute: 'team', enumValues: ['Secret squad'] },
    'employee.attr.grade_pay': { ...attr, label: 'Grade pay', attribute: 'grade_pay', restricted: true },
  });
  analytics.findRecords.mockReset().mockResolvedValue({ dataset: 'Employees', understood: 'x', checked: 2, total: 1, rows: [{ id: 'e1', label: 'Hidden Person', detail: '' }] });
});

describe('POST /api/data-quality/ask (D3.4)', () => {
  it('is for Owners and Admins only', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await ask('who has no start date')).status).toBe(403);
    authed.userId = null;
    expect((await ask('who has no start date')).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });

  it('finds records for the caller’s organisation', async () => {
    says(QUERY);
    const res = await ask('Which records are missing hire dates?');
    expect(res.status).toBe(200);
    expect((await res.json()).result.rows[0].label).toBe('Hidden Person');
    expect(analytics.findRecords.mock.calls[0]!.slice(0, 2)).toEqual(['org1', JSON.parse(QUERY)]);
  });

  it('sends field names, never names, values, records or restricted fields', async () => {
    says('{"entity":"employee","conditions":[{"field":"employee.fullName","operator":"equals","value":"PERSON_1"}]}');
    await ask('Is Jane Doe in there?');
    expect(analytics.findRecords.mock.calls[0]![1].conditions[0].value).toBe('Jane Doe');
    expect(sent()).toContain('employee.attr.team (Team)');
    expect(sent()).not.toMatch(/Jane Doe|Secret squad|Grade pay|grade_pay|baseSalary|Hidden Person/);
    const allowed = analytics.findRecords.mock.calls[0]![2];
    expect(allowed).not.toHaveProperty(['employee.attr.grade_pay']);
  });

  it('asks once more when a query does not check, still without names', async () => {
    says('nonsense', QUERY);
    expect((await ask('no start date')).status).toBe(200);
    analytics.findRecords.mockRejectedValue(new RecordQueryError('"Jane Doe" is not a field.'));
    says(QUERY, QUERY);
    const res = await ask('no start date');
    expect(res.status).toBe(422);
    expect(create).toHaveBeenCalledTimes(4);
    expect(sent()).not.toContain('Jane Doe');
  });

  it('passes on why a question cannot be answered, and checks the input', async () => {
    says('{"problem":"There is no field for shoe size."}');
    const res = await ask('who has big shoes');
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('There is no field for shoe size.');
    expect((await ask('')).status).toBe(422);
    expect((await ask('x'.repeat(301))).status).toBe(422);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
