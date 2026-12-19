import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics, ai, create } = vi.hoisted(() => {
  const create = vi.fn();
  return {
    db: { user: { findUnique: vi.fn() }, auditLog: { create: vi.fn(), findFirst: vi.fn() } },
    analytics: {
      getMetricFields: vi.fn(),
      listCalculatedFields: vi.fn(),
      createCalculatedField: vi.fn(),
      updateCalculatedField: vi.fn(),
      removeCalculatedField: vi.fn(),
      restoreCalculatedField: vi.fn(),
      previewFormula: vi.fn(),
    },
    ai: { getAIClient: vi.fn(() => ({ client: { chat: { completions: { create } } }, provider: { name: 'groq', defaultModel: 'm' } })), logPrompt: vi.fn() },
    create,
  };
});
const authed = vi.hoisted(() => ({ userId: 'clerk_1' as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => authed }));
vi.mock('@/lib/audit', () => ({ audit: vi.fn() }));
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

import { CalculatedFieldError, METRIC_FIELDS } from '@koora/analytics';
import { audit } from '@/lib/audit';
import { GET, POST } from '../route';
import { DELETE, PATCH } from '../[id]/route';
import { POST as preview } from '../preview/route';
import { POST as suggest } from '../suggest/route';

const req = (body: unknown, method = 'POST') =>
  new NextRequest('http://localhost/api/calculated-fields', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: 'c1' }) };
const FIELD = { entity: 'employee', label: 'Tenure', formula: 'year([Start date])' };
const says = (...replies: string[]) => replies.forEach((content) => create.mockResolvedValueOnce({ choices: [{ message: { content } }] }));

beforeEach(() => {
  vi.clearAllMocks();
  create.mockReset();
  authed.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  analytics.getMetricFields.mockResolvedValue({
    ...METRIC_FIELDS,
    'employee.attr.team': { label: 'Team', model: 'employee', column: null, attribute: 'team', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['Secret squad'] },
  });
});

describe('calculated field routes (D1.5)', () => {
  it('are for Owners and Admins only', async () => {
    const calls = () => [GET(), POST(req(FIELD)), PATCH(req({ restore: true }, 'PATCH'), params), DELETE(req({}), params), preview(req({ entity: 'employee', formula: 'x' })), suggest(req({ entity: 'employee', prompt: 'x' }))];
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await Promise.all(calls())).map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
    authed.userId = null;
    expect((await Promise.all(calls())).map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
    expect(analytics.createCalculatedField).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('lists fields and what a formula can use', async () => {
    analytics.listCalculatedFields.mockResolvedValue([]);
    const body = await (await GET()).json();
    const people = body.datasets.find((d: { entity: string }) => d.entity === 'employee');
    expect(people.fields).toContainEqual({ key: 'employee.startDate', label: 'Start date', type: 'date' });
    expect(people.fields.some((f: { key: string }) => f.key === 'employee.count')).toBe(false);
    expect(body.functions.length).toBeGreaterThan(5);
  });

  it('saves for the caller’s organisation and records it', async () => {
    analytics.createCalculatedField.mockResolvedValue({ id: 'c1', entity: 'employee', key: 'tenure', label: 'Tenure', formula: 'year([employee.startDate])' });
    const res = await POST(req(FIELD));
    expect(res.status).toBe(201);
    expect((await res.json()).field.fieldKey).toBe('employee.calc.tenure');
    expect(analytics.createCalculatedField).toHaveBeenCalledWith('org1', 'u1', FIELD);
    expect(audit).toHaveBeenCalledWith(expect.anything(), 'calculated_field.update', expect.anything(), expect.objectContaining({ created: true }));
  });

  it('passes on why a formula was refused, and rejects unknown input', async () => {
    analytics.createCalculatedField.mockRejectedValue(new CalculatedFieldError('There is no field called "X" here.', 422));
    const res = await POST(req(FIELD));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/no field called/);
    expect((await POST(req({ ...FIELD, organisationId: 'org2' }))).status).toBe(422);
    expect((await preview(req({ entity: 'employee', formula: 'x'.repeat(1001) }))).status).toBe(422);
    expect((await PATCH(req({ restore: false }, 'PATCH'), params)).status).toBe(422);
  });

  it('removes and puts back', async () => {
    analytics.removeCalculatedField.mockResolvedValue({ label: 'Tenure', formula: 'f' });
    analytics.restoreCalculatedField.mockResolvedValue({ label: 'Tenure', formula: 'f' });
    expect((await DELETE(req({}), params)).status).toBe(200);
    expect((await PATCH(req({ restore: true }, 'PATCH'), params)).status).toBe(200);
    expect(analytics.restoreCalculatedField).toHaveBeenCalledWith('org1', 'c1');
  });

  it('turns a description into a checked formula, without sending names, values or restricted fields', async () => {
    says('{"label":"Tenure in months","formula":"months_between([employee.startDate], if_blank([employee.endDate], today()))"}');
    const res = await suggest(req({ entity: 'employee', prompt: 'tenure in months like Jane Doe has' }));
    expect(await res.json()).toEqual({ label: 'Tenure in months', formula: 'months_between([Start date], if_blank([End date], today()))' });
    const sent = JSON.stringify(create.mock.calls[0]![0].messages);
    expect(sent).toContain('[employee.attr.team] Team');
    expect(sent).not.toContain('Jane Doe');
    expect(sent).not.toContain('Secret squad');
    says('{"problem":"There is no pay field."}');
    expect((await suggest(req({ entity: 'offer', prompt: 'yearly pay' }))).status).toBe(422);
    expect(JSON.stringify(create.mock.calls[1]![0].messages)).not.toContain('baseSalary');
  });

  it('sends a broken formula back once, then gives up', async () => {
    says('{"formula":"[Start date] + 1"}', '{"formula":"year([Start date])"}');
    expect((await (await suggest(req({ entity: 'employee', prompt: 'start year' }))).json()).formula).toBe('year([Start date])');
    says('nonsense', '{"formula":"drop([Start date])"}');
    const res = await suggest(req({ entity: 'employee', prompt: 'start year' }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/no function called drop/);
    expect(create).toHaveBeenCalledTimes(4);
  });
});
