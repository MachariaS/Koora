import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { getAIClient, getClientForProvider } from './client';
import { AIRateLimitError, AIProviderError, parseAIError } from './errors';
import { getActiveProviderName } from './providers';

export async function withFallback<T>(
  primaryFn: () => Promise<T>,
  fallbackFn: () => Promise<T>,
  options: { logFallback?: boolean } = {},
): Promise<T> {
  try {
    return await primaryFn();
  } catch (error) {
    const isRateLimit = error instanceof AIRateLimitError;
    const isServiceUnavailable =
      error instanceof AIProviderError && (error.statusCode === 429 || error.statusCode === 503);

    if (isRateLimit || isServiceUnavailable) {
      if (options.logFallback !== false) {
        console.warn(
          `[ai/fallback] primary failed (${(error as AIProviderError).statusCode ?? 'rate-limit'}), falling back`,
          { provider: (error as AIProviderError).provider, timestamp: new Date().toISOString() },
        );
      }
      return fallbackFn();
    }

    throw error;
  }
}

export interface CallWithFallbackParams {
  messages: ChatCompletionMessageParam[];
  model?: string;
  maxTokens?: number;
  stream?: false;
  systemPrompt?: string;
}

export async function callWithFallback(params: CallWithFallbackParams): Promise<string> {
  const { messages, model, maxTokens = 1024, systemPrompt } = params;

  const activeProvider = getActiveProviderName();

  const buildMessages = (): ChatCompletionMessageParam[] => {
    if (systemPrompt) {
      return [{ role: 'system', content: systemPrompt }, ...messages];
    }
    return messages;
  };

  const callProvider = async (providerName: 'groq' | 'gemini' | 'ollama'): Promise<string> => {
    const { client, provider } = getClientForProvider(providerName);
    const resolvedModel = model ?? provider.defaultModel;

    try {
      const response = await client.chat.completions.create({
        model: resolvedModel,
        messages: buildMessages(),
        max_tokens: maxTokens,
        stream: false,
      });

      return response.choices[0]?.message?.content ?? '';
    } catch (err) {
      throw parseAIError(err, providerName);
    }
  };

  if (activeProvider === 'ollama') {
    return callProvider('ollama');
  }

  return withFallback(
    () => callProvider('groq'),
    () => callProvider('gemini'),
  );
}
