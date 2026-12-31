import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIRateLimitError } from '@platform/ai';

// What Ask Koora streams back (K5). The AI is a stand-in: no live calls.
const askKoora = vi.fn();

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db')),
  prisma: { user: { findUnique: async () => ({ organisationId: 'org-1', role: 'MEMBER' }) } },
}));
vi.mock('@/lib/ai/privacy', () => ({ createOrgRedactor: async () => ({}) }));
vi.mock('@platform/ai', async () => ({
  ...(await vi.importActual<object>('@platform/ai')),
  getAIClient: () => ({ client: {}, provider: { name: 'groq', defaultModel: 'groq-big' } }),
}));
vi.mock('@/lib/ai/askKoora', async () => ({
  ...(await vi.importActual<object>('@/lib/ai/askKoora')),
  askKoora: (...args: unknown[]) => askKoora(...args),
}));

const { POST } = await import('../route');

const VIEW = { preset: '12m', from: '2026-01-02', to: '2027-01-01', departments: [], months: 12 };

async function events(body: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/copilot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const text = await res.text();
  return text
    .split('\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as { type: string; content?: string; message?: string; widgetType?: string });
}

describe('POST /api/copilot (K5)', () => {
  beforeEach(() => {
    askKoora.mockReset();
  });

  it('passes the dashboard view to Ask and streams the answer', async () => {
    askKoora.mockResolvedValue({ message: '5 people left in the last 12 months.', calls: [], steps: 2, tokensUsed: 0 });
    const out = await events({ message: 'How many left?', view: VIEW });
    expect(askKoora).toHaveBeenCalledWith(expect.objectContaining({ organisationId: 'org-1', question: 'How many left?', view: VIEW }));
    expect(out).toEqual([{ type: 'chunk', content: '5 people left in the last 12 months.' }, { type: 'done' }]);
  });

  it('turns a chart request into an action and keeps the JSON out of the reply', async () => {
    askKoora.mockResolvedValue({ message: 'Here is hiring by department.\n{"action":"add_widget","widgetType":"chart-department-breakdown","config":{}}', calls: [], steps: 1, tokensUsed: 0 });
    const out = await events({ message: 'Show hiring by department as a chart' });
    expect(out[0]).toEqual({ type: 'chunk', content: 'Here is hiring by department.' });
    expect(out[1]).toMatchObject({ type: 'action', widgetType: 'chart-department-breakdown' });
  });

  it('says how many seconds to wait when the AI is busy, never an empty reply', async () => {
    askKoora.mockRejectedValue(new AIRateLimitError('Rate limit reached', 'groq', 23_000));
    const out = await events({ message: 'How many left?' });
    expect(out).toEqual([{ type: 'error', message: "Koora's AI is busy. Try again in 23 seconds." }, { type: 'done' }]);
  });

  it('gives a clear message when something else fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    askKoora.mockRejectedValue(new Error('socket hang up'));
    const out = await events({ message: 'How many left?' });
    expect(out[0]).toEqual({ type: 'error', message: "Koora couldn't answer that. Try again in a moment." });
    log.mockRestore();
  });
});
