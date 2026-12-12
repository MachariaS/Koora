import { vi } from 'vitest';
import type OpenAI from 'openai';

export type ScriptedReply = { content?: string | null; calls?: Array<{ name: string; args: unknown }> };

/**
 * A fake OpenAI client that replays scripted replies: each reply is either a
 * set of tool calls or a final answer. Records every request it receives.
 */
export function scriptedClient(replies: ScriptedReply[]) {
  const requests: Array<{ messages: Array<{ role: string; content: unknown }>; tools?: unknown[] }> = [];
  let i = 0;
  const create = vi.fn(async (body: unknown) => {
    requests.push(JSON.parse(JSON.stringify(body)));
    const r = replies[Math.min(i++, replies.length - 1)]!;
    return {
      usage: { total_tokens: 50 },
      choices: [
        {
          message: {
            role: 'assistant',
            content: r.content ?? null,
            tool_calls: r.calls?.map((c, n) => ({
              id: `call_${i}_${n}`,
              type: 'function',
              function: { name: c.name, arguments: typeof c.args === 'string' ? c.args : JSON.stringify(c.args) },
            })),
          },
        },
      ],
    };
  });
  return { client: { chat: { completions: { create } } } as unknown as OpenAI, create, requests };
}
