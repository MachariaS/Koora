import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { getAIClient, getClientForProvider } from './client';
import { AIRateLimitError, AIProviderError, parseAIError } from './errors';
import { allowsCustomerData, getActiveProviderName, type ProviderName } from './providers';
import { logPrompt } from './privacy';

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
  /**
   * Whether the prompt carries customer data. Defaults to true: such prompts
   * never fall back to the Gemini free tier. Pass false only for prompts with
   * no customer data at all.
   */
  containsCustomerData?: boolean;
  /** Label for prompt logs (AI_LOG_PROMPTS=true). */
  source?: string;
}

export async function callWithFallback(params: CallWithFallbackParams): Promise<string> {
  const {
    messages,
    model,
    maxTokens = 1024,
    systemPrompt,
    containsCustomerData = true,
    source = 'callWithFallback',
  } = params;

  const activeProvider = getActiveProviderName();

  const buildMessages = (): ChatCompletionMessageParam[] => {
    if (systemPrompt) {
      return [{ role: 'system', content: systemPrompt }, ...messages];
    }
    return messages;
  };

  const callProvider = async (providerName: ProviderName): Promise<string> => {
    const { client, provider } = getClientForProvider(providerName);
    const resolvedModel = model ?? provider.defaultModel;
    const outgoing = buildMessages();
    logPrompt(source, providerName, outgoing);

    try {
      const response = await client.chat.completions.create({
        model: resolvedModel,
        messages: outgoing,
        max_tokens: maxTokens,
        stream: false,
      });

      return response.choices[0]?.message?.content ?? '';
    } catch (err) {
      throw parseAIError(err, providerName);
    }
  };

  // Mistral's client sends its own calls to Groq when Mistral is down or busy.
  if (activeProvider === 'mistral') {
    return callProvider('mistral');
  }

  if (containsCustomerData && !allowsCustomerData('gemini')) {
    return callProvider('groq');
  }

  return withFallback(
    () => callProvider('groq'),
    () => callProvider('gemini'),
  );
}
