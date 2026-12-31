import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for the SDK client: nothing leaves the machine.
type Call = { baseURL: string; apiKey: string; model: string };
const calls: Call[] = [];
let mistralAnswer: () => unknown = () => 'from mistral';

vi.mock('openai', async (importOriginal) => {
  const real = (await importOriginal()) as typeof import('openai');
  class FakeOpenAI {
    static APIConnectionError = real.default.APIConnectionError;
    chat: { completions: { create: (body: { model: string }) => Promise<unknown> } };
    constructor(opts: { baseURL: string; apiKey: string }) {
      this.chat = {
        completions: {
          create: async (body) => {
            calls.push({ baseURL: opts.baseURL, apiKey: opts.apiKey, model: body.model });
            if (!opts.baseURL.includes('mistral.ai')) return 'from groq';
            const answer = mistralAnswer();
            if (answer instanceof Error || (answer as { status?: number }).status) throw answer;
            return answer;
          },
        },
      };
    }
  }
  return { ...real, default: FakeOpenAI };
});

const { clearClientCache, getClientForProvider } = await import('../client');
const status = (s: number) => Object.assign(new Error(`HTTP ${s}`), { status: s });

describe('Mistral, with Groq behind it', () => {
  beforeEach(() => {
    vi.stubEnv('MISTRAL_API_KEY', 'mistral-key');
    vi.stubEnv('MISTRAL_MODEL', 'mistral-small-latest');
    vi.stubEnv('GROQ_API_KEY', 'groq-key');
    vi.stubEnv('GROQ_MODEL', 'groq-big');
    clearClientCache();
    calls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    clearClientCache();
  });

  const ask = () =>
    getClientForProvider('mistral').client.chat.completions.create({
      model: 'mistral-small-latest',
      messages: [{ role: 'user', content: 'hi' }],
    }) as unknown as Promise<string>;

  it('sends the Mistral key and model when Mistral answers', async () => {
    mistralAnswer = () => 'from mistral';
    expect(await ask()).toBe('from mistral');
    expect(calls).toEqual([{ baseURL: 'https://api.mistral.ai/v1', apiKey: 'mistral-key', model: 'mistral-small-latest' }]);
  });

  it('uses Groq when Mistral is busy, down or unreachable', async () => {
    for (const fail of [status(429), status(503), new (await import('openai')).default.APIConnectionError({ message: 'timed out' })]) {
      calls.length = 0;
      mistralAnswer = () => fail;
      expect(await ask()).toBe('from groq');
      expect(calls.map((c) => [c.apiKey, c.model])).toEqual([['mistral-key', 'mistral-small-latest'], ['groq-key', 'groq-big']]);
    }
  });

  it('does not hide a wrong key or a bad request behind Groq', async () => {
    for (const s of [401, 400, 422]) {
      calls.length = 0;
      mistralAnswer = () => status(s);
      await expect(ask()).rejects.toMatchObject({ status: s });
      expect(calls).toHaveLength(1);
    }
  });

  it('fails as before when no Groq key is set', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    mistralAnswer = () => status(503);
    await expect(ask()).rejects.toMatchObject({ status: 503 });
  });
});
