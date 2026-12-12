import { describe, it, expect, vi } from 'vitest';
import type OpenAI from 'openai';
import { runToolLoop, type LoopTool } from '../toolLoop';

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
});
