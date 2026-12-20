import { afterEach, describe, expect, it } from 'vitest';
import { withReasoningRoom } from '../client';
import { getModel } from '../models';

const before = { ...process.env };
afterEach(() => {
  process.env = { ...before };
});

describe('reasoning models', () => {
  it('get room to think on top of the reply asked for', () => {
    expect(withReasoningRoom({ model: 'openai/gpt-oss-20b', max_tokens: 20 })).toEqual({ model: 'openai/gpt-oss-20b', reasoning_effort: 'low', max_tokens: 1044 });
    const other = { model: 'gemini-2.5-flash', max_tokens: 20 };
    expect(withReasoningRoom(other)).toBe(other);
  });

  it('can be replaced by a setting', () => {
    process.env.AI_PROVIDER = 'groq';
    delete process.env.GROQ_MODEL;
    expect(getModel('default')).toBe('openai/gpt-oss-120b');
    process.env.GROQ_MODEL = 'next-model';
    process.env.GROQ_FAST_MODEL = 'next-fast';
    expect([getModel('default'), getModel('fast')]).toEqual(['next-model', 'next-fast']);
  });
});
