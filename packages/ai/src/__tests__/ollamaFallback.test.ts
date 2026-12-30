import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for the SDK client: nothing leaves the machine.
type Call = { baseURL: string; apiKey: string; model: string };
const calls: Call[] = [];
let ollamaAnswer: () => unknown = () => 'from qwen';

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
            if (!opts.baseURL.includes('gate.example')) return 'from groq';
            const answer = ollamaAnswer();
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

describe('a self-hosted model behind a tunnel', () => {
  beforeEach(() => {
    vi.stubEnv('OLLAMA_BASE_URL', 'https://gate.example.ts.net/v1');
    vi.stubEnv('OLLAMA_API_KEY', 'gate-key');
    vi.stubEnv('OLLAMA_MODEL', 'koora-qwen');
    vi.stubEnv('GROQ_API_KEY', 'groq-key');
    vi.stubEnv('GROQ_MODEL', 'groq-big');
    clearClientCache();
    calls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    clearClientCache();
  });

  const ask = () => getClientForProvider('ollama').client.chat.completions.create({ model: 'koora-qwen', messages: [{ role: 'user', content: 'hi' }] }) as unknown as Promise<string>;

  it('sends the gate key and uses the model when it answers', async () => {
    ollamaAnswer = () => 'from qwen';
    expect(await ask()).toBe('from qwen');
    expect(calls).toEqual([{ baseURL: 'https://gate.example.ts.net/v1', apiKey: 'gate-key', model: 'koora-qwen' }]);
  });

  it('uses Groq while the machine is off or the tunnel is down', async () => {
    for (const fail of [status(502), status(530), new (await import('openai')).default.APIConnectionError({ message: 'timed out' })]) {
      calls.length = 0;
      ollamaAnswer = () => fail;
      expect(await ask()).toBe('from groq');
      expect(calls.map((c) => [c.apiKey, c.model])).toEqual([['gate-key', 'koora-qwen'], ['groq-key', 'groq-big']]);
    }
  });

  it('does not hide a wrong key or a bad request behind Groq', async () => {
    for (const s of [401, 400]) {
      calls.length = 0;
      ollamaAnswer = () => status(s);
      await expect(ask()).rejects.toMatchObject({ status: s });
      expect(calls).toHaveLength(1);
    }
  });

  it('fails as before when no Groq key is set', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    ollamaAnswer = () => status(502);
    await expect(ask()).rejects.toMatchObject({ status: 502 });
  });
});
