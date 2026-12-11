import OpenAI from 'openai';
import { PROVIDERS, allowsCustomerData, getActiveProviderName, type ProviderConfig } from './providers';
import { AIProviderError } from './errors';

const clientCache = new Map<string, OpenAI>();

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
