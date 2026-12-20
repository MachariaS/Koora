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

function createClient(provider: ProviderConfig): OpenAI {
  const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseURL });
  const completions = client.chat.completions;
  const create = completions.create.bind(completions) as (body: { model: string }, options?: unknown) => unknown;
  completions.create = ((body: { model: string }, options?: unknown) => create(withReasoningRoom(body), options)) as typeof completions.create;
  return client;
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
