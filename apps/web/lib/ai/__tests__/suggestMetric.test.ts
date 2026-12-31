import { beforeEach, describe, expect, it, vi } from 'vitest';

// The AI and the database are stand-ins: no live calls, no daily limit used.
const replies: string[] = [];
const sent: Array<{ messages: Array<{ role: string; content: string }>; max_tokens: number; response_format?: unknown }> = [];
const create = vi.fn(async (body: (typeof sent)[number]) => {
  sent.push(structuredClone(body));
  return { choices: [{ message: { content: replies.shift() ?? '' } }] };
});
const executeMetric = vi.fn(async () => ({ value: 11, formattedValue: '22.9%' }) as { value: number; formattedValue: string; error?: string });

vi.mock('@platform/ai', () => ({
  getAIClient: () => ({ client: { chat: { completions: { create } } }, provider: { name: 'groq', defaultModel: 'groq-big' } }),
  logPrompt: () => {},
}));
vi.mock('@koora/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@koora/analytics')>()),
  getMetricFields: async () => ({}),
  executeMetric: (...args: unknown[]) => executeMetric(...(args as [])),
}));
vi.mock('@/lib/ai/privacy', () => ({
  createOrgRedactor: async () => ({ redact: (s: string) => s, restore: (s: string) => s }),
}));

const { suggestMetric, stripNulls, SUGGEST_FAILED } = await import('../suggestMetric');

// What the model wrote on 23 Dec for "Percentage of active employees who are contractors".
const CONTRACTOR_SHARE = JSON.stringify({
  title: 'Contractors among active employees',
  field: 'employee.headcount',
  aggregation: 'ratio',
  measure: 'count',
  filters: [{ field: 'employee.employmentType', operator: 'equals', value: 'CONTRACTOR' }],
  rateFilters: [],
  groupBy: null,
  splitBy: null,
  dateField: null,
  dateWindow: null,
  denominator: { field: 'employee.headcount', aggregation: 'count', filters: [], dateField: null },
  percent: true,
});

describe('Build a metric (K6)', () => {
  beforeEach(() => {
    replies.length = 0;
    sent.length = 0;
    create.mockClear();
    executeMetric.mockClear();
    executeMetric.mockResolvedValue({ value: 11, formattedValue: '22.9%' });
  });

  it('accepts a reply that writes null for the fields it leaves out', async () => {
    replies.push(CONTRACTOR_SHARE);
    const result = await suggestMetric('org', 'Percentage of active employees who are contractors');
    expect(result).toMatchObject({ ok: true, title: 'Contractors among active employees', preview: { formattedValue: '22.9%' } });
    if (!result.ok) return;
    expect(result.metricConfig).not.toHaveProperty('groupBy');
    expect(result.metricConfig.denominator).not.toHaveProperty('dateField');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('asks for JSON and leaves room for a ratio with filters', async () => {
    replies.push(CONTRACTOR_SHARE);
    await suggestMetric('org', 'Percentage of active employees who are contractors');
    expect(sent[0].response_format).toEqual({ type: 'json_object' });
    expect(sent[0].max_tokens).toBeGreaterThan(400);
  });

  it('tells the model what was wrong and asks once more', async () => {
    replies.push('{"field": "employee.count", "aggregation": "median", "filters": []}');
    replies.push('{"title": "Leavers", "field": "employee.count", "aggregation": "count", "filters": [], "rateFilters": []}');
    const result = await suggestMetric('org', 'Count of leavers');
    expect(result.ok).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    const retry = sent[1].messages.at(-1)!;
    expect(retry.role).toBe('user');
    expect(retry.content).toContain('aggregation');
  });

  it('retries when the preview cannot be run, e.g. a field from another dataset', async () => {
    executeMetric.mockResolvedValueOnce({ value: 0, formattedValue: '', error: 'Filters must use the same dataset.' });
    replies.push(CONTRACTOR_SHARE, CONTRACTOR_SHARE);
    const result = await suggestMetric('org', 'Percentage of active employees who are contractors');
    expect(result.ok).toBe(true);
    expect(sent[1].messages.at(-1)!.content).toContain('Filters must use the same dataset.');
  });

  it('gives up after one retry with a plain message, keeping the detail out of it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    replies.push('not json', '{"aggregation": "count"}');
    const result = await suggestMetric('org', 'Something vague');
    expect(result).toEqual({ ok: false, error: SUGGEST_FAILED });
    expect(create).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('passes an AI error through, so a rate limit is reported as one', async () => {
    const limit = Object.assign(new Error('Rate limit reached'), { status: 429 });
    create.mockRejectedValueOnce(limit);
    const result = await suggestMetric('org', 'Count of leavers');
    expect(result).toMatchObject({ ok: false, aiError: limit, provider: 'groq' });
  });
});

describe('stripNulls', () => {
  it('drops nulls at every level, including inside arrays', () => {
    expect(stripNulls({ a: null, b: { c: null, d: 1 }, e: [null, { f: null, g: 'x' }] })).toEqual({ b: { d: 1 }, e: [{ g: 'x' }] });
  });
});
