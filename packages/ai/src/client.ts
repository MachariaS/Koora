import OpenAI from 'openai';
import { PROVIDERS, allowsCustomerData, getActiveProviderName, type ProviderConfig } from './providers';
import { AIProviderError } from './errors';

const clientCache = new Map<string, OpenAI>();

/** Reply room added for a model that thinks before it answers; its thinking counts towards the reply limit. */
const REASONING_ROOM = 1024;

/** Keeps a reasoning model's thinking short, and stops it from using up the reply the caller asked for. */
export function withReasoningRoom<T extends { model: string; max_tokens?: number | null }>(body: T): T {
  if (!body.model.startsWith('openai/gpt-oss')) return body;
  return { reasoning_effort: 'low', ...body, ...(body.max_tokens ? { max_tokens: body.max_tokens + REASONING_ROOM } : {}) };
}

/** How long to wait for a self-hosted model before trying Groq. A sleeping laptop should not hang a request. */
const OLLAMA_TIMEOUT_MS = 90_000;

/**
 * Whether a failed Ollama call means the model could not be reached (the machine
 * is off or asleep, the tunnel or gate is down, it timed out), rather than a
 * problem with the request itself, which Groq would refuse too.
 */
export function isUnreachable(err: unknown): boolean {
  if (err instanceof OpenAI.APIConnectionError) return true; // includes timeouts
  const status = (err as { status?: number } | null)?.status;
  return status === undefined || status === 404 || status === 502 || status === 503 || status === 504 || status === 530;
}

type Create = (body: { model: string; stream?: boolean | null }, options?: unknown) => unknown;

function createClient(provider: ProviderConfig): OpenAI {
  const ollama = provider.name === 'ollama';
  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
    ...(ollama ? { timeout: Number(process.env.OLLAMA_TIMEOUT_MS) || OLLAMA_TIMEOUT_MS, maxRetries: 0 } : {}),
  });
  const completions = client.chat.completions;
  const create = completions.create.bind(completions) as Create;
  const send: Create = (body, options) => create(withReasoningRoom(body), options);
  completions.create = (ollama ? withGroqFallback(send) : send) as typeof completions.create;
  return client;
}

/**
 * Sends a self-hosted model's calls to Groq while the model cannot be reached,
 * when a Groq key is set. The model is swapped for Groq's of the same tier.
 */
function withGroqFallback(send: Create): Create {
  return async (body, options) => {
    try {
      return await send(body, options);
    } catch (err) {
      if (!PROVIDERS.groq.apiKey || !isUnreachable(err)) throw err;
      const fast = body.model === (process.env.OLLAMA_FAST_MODEL || '') && body.model !== PROVIDERS.ollama.defaultModel;
      const model = fast ? PROVIDERS.groq.fallbackModel! : PROVIDERS.groq.defaultModel;
      console.warn('[ai] Ollama could not be reached, using Groq', { model, reason: (err as Error).message?.slice(0, 120) });
      const { client: groq } = getClientForProvider('groq');
      return groq.chat.completions.create({ ...body, model } as Parameters<typeof groq.chat.completions.create>[0], options as never);
    }
  };
}

export interface AIClientOptions {
  /**
   * Set when the prompt carries customer data. If the active provider may not
   * receive it (the Gemini free tier), Groq is used instead.
   */
  containsCustomerData?: boolean;
}

export function getAIClient(options: AIClientOptions = {}): { client: OpenAI; provider: ProviderConfig } {
  let providerName = getActiveProviderName();
  if (options.containsCustomerData && !allowsCustomerData(providerName)) {
    if (!PROVIDERS.groq.apiKey) {
      throw new AIProviderError(
        `Customer data cannot be sent to ${providerName}, and GROQ_API_KEY is not set.`,
        providerName,
      );
    }
    providerName = 'groq';
  }
  const provider = PROVIDERS[providerName];

  let client = clientCache.get(providerName);
  if (!client) {
    client = createClient(provider);
    clientCache.set(providerName, client);
  }

  return { client, provider };
}

export function getClientForProvider(providerName: 'groq' | 'gemini' | 'ollama'): { client: OpenAI; provider: ProviderConfig } {
  const provider = PROVIDERS[providerName];

  let client = clientCache.get(providerName);
  if (!client) {
    client = createClient(provider);
    clientCache.set(providerName, client);
  }

  return { client, provider };
}

export function clearClientCache(): void {
  clientCache.clear();
}
