import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIRateLimitError } from '@platform/ai';

// The AI and the metric engine are stand-ins: no live calls, no daily limit used.
type Reply = { content?: string; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> };
const replies: Reply[] = [];
const sent: Array<{ messages: Array<{ role: string; content: string }>; tools?: Array<{ function: { name: string } }> }> = [];
const create = vi.fn(async (body: (typeof sent)[number]) => {
  sent.push(structuredClone(body));
  return { choices: [{ message: { content: null, ...replies.shift() } }], usage: { total_tokens: 100 } };
});
const client = { chat: { completions: { create } } } as never;

const FIELDS = {
  'employee.count': { label: 'Employee count', model: 'employee', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false },
  'employee.department': { label: 'Department', model: 'employee', column: 'department', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.endDate': { label: 'End date', model: 'employee', column: 'endDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.status': { label: 'Employee status', model: 'employee', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['ACTIVE', 'INACTIVE'] },
  'offer.baseSalary': { label: 'Offer base salary', model: 'offer', column: 'baseSalary', type: 'number', aggregations: ['average'], groupable: false, filterable: true, restricted: true },
};
const LEAVERS = {
  value: 5,
  formattedValue: '5',
  breakdown: ['Finance', 'Engineering', 'Marketing', 'Operations', 'People'].map((label) => ({ label, value: 1 })),
};
const executeMetric = vi.fn<(...args: unknown[]) => Promise<Record<string, unknown>>>(async () => LEAVERS);

vi.mock('@koora/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@koora/analytics')>()),
  getMetricFields: async () => FIELDS,
  executeMetric: (...args: unknown[]) => executeMetric(...args),
}));

const { askKoora, askTools, buildAskSystemPrompt, busyMessage, ASK_NO_ANSWER } = await import('../askKoora');

const redactor = {
  redact: (s: string) => s,
  restore: (s: string) => s,
  redactMessages: <T,>(m: T) => m,
} as never;

const VIEW = { preset: '90d' as const, from: '2026-10-03', to: '2027-01-01', departments: ['Finance'], months: 3 };
const LEAVERS_QUESTION = 'How many people left in the last 12 months, and from which departments?';

function ask(question = LEAVERS_QUESTION) {
  return askKoora({ organisationId: 'org-1', question, history: [], view: VIEW, client, model: 'groq-big', provider: 'groq', redactor });
}

describe('Ask Koora (K5)', () => {
  beforeEach(() => {
    replies.length = 0;
    sent.length = 0;
    create.mockClear();
    executeMetric.mockClear();
  });

  it('holds no fixed numbers, puts the fixed rules first and the dashboard period last', () => {
    const prompt = buildAskSystemPrompt(FIELDS as never, new Date('2027-01-01T09:00:00Z'), VIEW);
    expect(prompt).not.toMatch(/attritionRatePct|headcount":|newHiresLast90Days/);
    expect(prompt.startsWith('You are Ask Koora')).toBe(true);
    expect(prompt.trimEnd().endsWith('It is filtered to the departments Finance.')).toBe(true);
    expect(prompt).toContain('The dashboard shows 2026-10-03 to 2027-01-01.');
    expect(prompt).toContain('Never turn a number for one period into another');
    // Restricted fields never reach the AI.
    expect(prompt).not.toContain('offer.baseSalary');
  });

  it('starts every prompt the same way whatever the date and dashboard, so the provider can cache it', () => {
    const a = buildAskSystemPrompt(FIELDS as never, new Date('2027-01-01'), VIEW);
    const b = buildAskSystemPrompt(FIELDS as never, new Date('2027-03-15'), undefined);
    const shared = a.slice(0, a.indexOf('Today is'));
    expect(b.startsWith(shared)).toBe(true);
  });

  it('offers only the read-only tools run_metric and find_values', () => {
    expect(askTools('org-1').map((t) => t.name).sort()).toEqual(['find_values', 'run_metric']);
  });

  it('answers the leavers question from run_metric, not from the prompt', async () => {
    replies.push(
      {
        tool_calls: [
          {
            id: 'c1',
            type: 'function',
            function: {
              name: 'run_metric',
              arguments: JSON.stringify({
                metricConfig: { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], dateField: 'employee.endDate', dateWindow: 'last_365', groupBy: 'employee.department' },
              }),
            },
          },
        ],
      },
      { content: '5 people left in the last 12 months (2 Jan 2026 to 1 Jan 2027): one each in Finance, Engineering, Marketing, Operations and People.' },
    );
    const result = await ask();
    expect(result.message).toMatch(/^5 people left in the last 12 months/);
    expect(executeMetric).toHaveBeenCalledWith('org-1', expect.objectContaining({ dateField: 'employee.endDate', dateWindow: 'last_365', groupBy: 'employee.department' }));
    expect(create).toHaveBeenCalledTimes(2);
    // The tool result went back to the model.
    expect(sent[1]!.messages.at(-1)).toMatchObject({ role: 'tool' });
    expect(sent[1]!.messages.at(-1)!.content).toContain('Operations');
    expect(sent[0]!.tools!.map((t) => t.function.name).sort()).toEqual(['find_values', 'run_metric']);
  });

  it('never returns an empty reply', async () => {
    replies.push({ content: '' });
    const result = await ask();
    expect(result.message).toBe(ASK_NO_ANSWER);
  });

  it('stops after a few steps instead of looping', async () => {
    const call = { tool_calls: [{ id: 'c', type: 'function' as const, function: { name: 'find_values', arguments: '{"field":"employee.department"}' } }] };
    for (let i = 0; i < 10; i++) replies.push(call);
    await ask();
    expect(create.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('passes a long rate limit up to the caller', async () => {
    create.mockRejectedValueOnce(Object.assign(new Error('Rate limit reached'), { status: 429, headers: { 'retry-after': '45' } }));
    await expect(ask()).rejects.toBeInstanceOf(AIRateLimitError);
  });

  it('says how long to wait when the AI is busy', () => {
    expect(busyMessage(new AIRateLimitError('busy', 'groq', 12_000))).toBe("Koora's AI is busy. Try again in 12 seconds.");
    expect(busyMessage(new AIRateLimitError('busy', 'groq', 400))).toBe("Koora's AI is busy. Try again in 1 second.");
    expect(busyMessage(new AIRateLimitError('busy', 'groq'))).toBe("Koora's AI is busy. Try again in 60 seconds.");
    expect(busyMessage(new AIRateLimitError('busy', 'groq', 300_000))).toBe("Koora's AI is busy. Try again in 5 minutes.");
    expect(busyMessage(new AIRateLimitError('busy', 'groq', 5 * 3_600_000))).toBe("Koora's AI has used up today's allowance. Try again in about 5 hours.");
  });
});
