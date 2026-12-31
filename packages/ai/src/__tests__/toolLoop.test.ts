import { afterEach, describe, it, expect, vi } from 'vitest';
import type OpenAI from 'openai';
import { runToolLoop, MIN_STEP_MS, type LoopTool } from '../toolLoop';
import { AIRateLimitError } from '../errors';

type Reply = { content?: string | null; calls?: Array<{ name: string; args: string }>; tokens?: number };

/** A fake client that replays scripted replies and records what it was sent. */
function scriptedClient(replies: Reply[]) {
  const sent: unknown[] = [];
  let i = 0;
  const create = vi.fn(async (body: unknown) => {
    sent.push(JSON.parse(JSON.stringify(body)));
    const r = replies[Math.min(i++, replies.length - 1)]!;
    return {
      usage: { total_tokens: r.tokens ?? 100 },
      choices: [
        {
          message: {
            role: 'assistant',
            content: r.content ?? null,
            tool_calls: r.calls?.map((c, n) => ({
              id: `call_${i}_${n}`,
              type: 'function',
              function: { name: c.name, arguments: c.args },
            })),
          },
        },
      ],
    };
  });
  return { client: { chat: { completions: { create } } } as unknown as OpenAI, create, sent };
}

const echo: LoopTool = {
  name: 'echo',
  description: 'Echo',
  parameters: { type: 'object', properties: { text: { type: 'string' } } },
  execute: async (args) => ({ echoed: (args as { text: string }).text }),
};

describe('runToolLoop', () => {
  it('runs tools until the model answers', async () => {
    const { client, sent } = scriptedClient([
      { calls: [{ name: 'echo', args: '{"text":"hi"}' }] },
      { content: 'All done' },
    ]);
    const result = await runToolLoop({ client, model: 'm', messages: [{ role: 'user', content: 'go' }], tools: [echo] });

    expect(result.message).toBe('All done');
    expect(result.stopReason).toBe('done');
    expect(result.calls).toEqual([{ name: 'echo', args: { text: 'hi' }, result: { echoed: 'hi' } }]);
    const second = sent[1] as { messages: Array<{ role: string; content: string }> };
    expect(second.messages.at(-1)).toMatchObject({ role: 'tool', content: '{"echoed":"hi"}' });
  });

  it('returns tool errors to the model instead of throwing', async () => {
    const failing: LoopTool = { ...echo, name: 'fail', execute: async () => { throw new Error('bad input'); } };
    const { client, sent } = scriptedClient([
      { calls: [{ name: 'fail', args: '{}' }, { name: 'missing', args: '{}' }, { name: 'echo', args: 'not json' }] },
      { content: 'ok' },
    ]);
    const result = await runToolLoop({ client, model: 'm', messages: [], tools: [echo, failing] });

    expect(result.calls.map((c) => c.error)).toEqual(['bad input', 'Unknown tool: missing', 'Arguments were not valid JSON.']);
    const toolMsgs = (sent[1] as { messages: Array<{ role: string; content: string }> }).messages.filter((m) => m.role === 'tool');
    expect(toolMsgs[0]!.content).toBe('{"error":"bad input"}');
  });

  it('stops at the step limit and withholds tools on the last step', async () => {
    const { client, sent } = scriptedClient([{ content: 'thinking', calls: [{ name: 'echo', args: '{"text":"x"}' }] }]);
    const result = await runToolLoop({ client, model: 'm', messages: [], tools: [echo], maxSteps: 3 });

    expect(result.stopReason).toBe('max_steps');
    expect(result.steps).toBe(3);
    expect(result.calls).toHaveLength(2);
    expect((sent[2] as { tools?: unknown }).tools).toBeUndefined();
  });

  it('stops when the token budget is spent', async () => {
    const { client, create } = scriptedClient([{ calls: [{ name: 'echo', args: '{"text":"x"}' }], tokens: 600 }]);
    const result = await runToolLoop({ client, model: 'm', messages: [], tools: [echo], tokenBudget: 1000 });

    expect(result.stopReason).toBe('token_budget');
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.tokensUsed).toBe(1200);
  });

  it('passes arguments and results through the transforms', async () => {
    const { client, sent } = scriptedClient([{ calls: [{ name: 'echo', args: '{"text":"[PERSON_1]"}' }] }, { content: 'done' }]);
    const result = await runToolLoop({
      client,
      model: 'm',
      messages: [],
      tools: [echo],
      transformArgs: (s) => s.replace('[PERSON_1]', 'Jane Doe'),
      transformResult: (s) => s.replace('Jane Doe', '[PERSON_1]'),
    });

    expect(result.calls[0]!.result).toEqual({ echoed: 'Jane Doe' });
    const toolMsg = (sent[1] as { messages: Array<{ role: string; content: string }> }).messages.at(-1)!;
    expect(toolMsg.content).toBe('{"echoed":"[PERSON_1]"}');
  });

  describe('deadline and rate limits (K4)', () => {
    afterEach(() => vi.useRealTimers());
    const rateLimited = (seconds: number) => Object.assign(new Error('Rate limit reached'), { status: 429, headers: { 'retry-after': String(seconds) } });

    it('starts no model call too close to the deadline and keeps what it has', async () => {
      const { client, create } = scriptedClient([{ content: 'checking', calls: [{ name: 'echo', args: '{"text":"a"}' }] }, { content: 'never sent' }]);
      let now = 1_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const echoSlow: LoopTool = { ...echo, execute: async (args) => { now += 50_000; return echo.execute(args); } };
      const result = await runToolLoop({ client, model: 'm', messages: [], tools: [echoSlow], deadline: 1_000_000 + 52_000 });
      expect(create).toHaveBeenCalledTimes(1);
      expect(result.stopReason).toBe('deadline');
      expect(result.calls).toHaveLength(1);
      expect(result.message).toBe('checking');
      vi.restoreAllMocks();
    });

    it('limits each model call to the time left and turns off the SDK retries', async () => {
      const { client, create } = scriptedClient([{ content: 'done' }]);
      await runToolLoop({ client, model: 'm', messages: [], tools: [echo], deadline: Date.now() + 30_000 });
      const options = create.mock.calls[0]![1 as never] as { timeout: number; maxRetries: number };
      expect(options.maxRetries).toBe(0);
      expect(options.timeout).toBeGreaterThan(MIN_STEP_MS);
      expect(options.timeout).toBeLessThanOrEqual(30_000);
    });

    it('waits once for a short rate limit, then carries on', async () => {
      vi.useFakeTimers();
      const { client, create } = scriptedClient([{ content: 'done' }]);
      create.mockRejectedValueOnce(rateLimited(3));
      const run = runToolLoop({ client, model: 'm', messages: [], tools: [echo], deadline: Date.now() + 50_000 });
      await vi.advanceTimersByTimeAsync(3_000);
      const result = await run;
      expect(result).toMatchObject({ message: 'done', stopReason: 'done' });
      expect(create).toHaveBeenCalledTimes(2);
    });

    it('does not wait when the wait would run past the deadline', async () => {
      const { client, create } = scriptedClient([{ content: 'done' }]);
      create.mockRejectedValueOnce(rateLimited(15));
      await expect(runToolLoop({ client, model: 'm', messages: [], tools: [echo], deadline: Date.now() + 18_000 })).rejects.toBeInstanceOf(AIRateLimitError);
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('does not wait out a long rate limit', async () => {
      const { client } = scriptedClient([{ content: 'done' }]);
      const create = client.chat.completions.create as unknown as ReturnType<typeof vi.fn>;
      create.mockRejectedValueOnce(rateLimited(60));
      const err = await runToolLoop({ client, model: 'm', messages: [], tools: [echo], deadline: Date.now() + 50_000 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AIRateLimitError);
      expect((err as AIRateLimitError).retryAfterMs).toBe(60_000);
    });
  });
});
