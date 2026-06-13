import OpenAI from 'openai';
import { PROVIDERS, getActiveProviderName, type ProviderConfig } from './providers';

const clientCache = new Map<string, OpenAI>();

export function getAIClient(): { client: OpenAI; provider: ProviderConfig } {
  const providerName = getActiveProviderName();
  const provider = PROVIDERS[providerName];

  let client = clientCache.get(providerName);
  if (!client) {
    client = new OpenAI({
      apiKey: provider.apiKey,
      baseURL: provider.baseURL,
    });
    clientCache.set(providerName, client);
  }

  return { client, provider };
}

export function getClientForProvider(providerName: 'groq' | 'gemini' | 'ollama'): { client: OpenAI; provider: ProviderConfig } {
  const provider = PROVIDERS[providerName];

  let client = clientCache.get(providerName);
  if (!client) {
    client = new OpenAI({
      apiKey: provider.apiKey,
      baseURL: provider.baseURL,
    });
    clientCache.set(providerName, client);
  }

  return { client, provider };
}

export function clearClientCache(): void {
  clientCache.clear();
}
