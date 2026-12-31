export type ProviderName = 'groq' | 'gemini' | 'mistral';

export type ProviderConfig = {
  name: ProviderName;
  baseURL: string;
  apiKey: string;
  defaultModel: string;
  fallbackModel?: string;
  maxContextTokens: number;
  requestsPerMinute: number;
  requestsPerDay: number;
  supportsStreaming: boolean;
  supportsSystemPrompt: boolean;
};

export const PROVIDERS: Record<ProviderName, ProviderConfig> = {
  groq: {
    name: 'groq',
    baseURL: 'https://api.groq.com/openai/v1',
    get apiKey() {
      return process.env.GROQ_API_KEY ?? '';
    },
    // Groq retires models at short notice, so both can be changed without a release.
    get defaultModel() {
      return process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
    },
    get fallbackModel() {
      return process.env.GROQ_FAST_MODEL || 'openai/gpt-oss-20b';
    },
    maxContextTokens: 32768,
    requestsPerMinute: 30,
    requestsPerDay: 14400,
    supportsStreaming: true,
    supportsSystemPrompt: true,
  },
  gemini: {
    name: 'gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    get apiKey() {
      return process.env.GEMINI_API_KEY ?? '';
    },
    defaultModel: 'gemini-2.5-flash',
    fallbackModel: 'gemini-2.0-flash-lite',
    maxContextTokens: 1_000_000,
    requestsPerMinute: 10,
    requestsPerDay: 250,
    supportsStreaming: true,
    supportsSystemPrompt: true,
  },
  mistral: {
    name: 'mistral',
    baseURL: 'https://api.mistral.ai/v1',
    get apiKey() {
      return process.env.MISTRAL_API_KEY ?? '';
    },
    get defaultModel() {
      return process.env.MISTRAL_MODEL || 'mistral-small-latest';
    },
    get fallbackModel() {
      return process.env.MISTRAL_FAST_MODEL || 'mistral-small-latest';
    },
    maxContextTokens: 128000,
    // The free plan allows one request a second.
    requestsPerMinute: 60,
    requestsPerDay: 86400,
    supportsStreaming: true,
    supportsSystemPrompt: true,
  },
};

export function getActiveProviderName(): ProviderName {
  const val = process.env.AI_PROVIDER ?? 'groq';
  if (val === 'groq' || val === 'gemini' || val === 'mistral') return val;
  console.warn(`[ai] Unknown AI_PROVIDER "${val}", defaulting to groq`);
  return 'groq';
}

export function getActiveProvider(): ProviderConfig {
  return PROVIDERS[getActiveProviderName()];
}

/**
 * Whether a prompt carrying customer data may go to this provider. The Gemini
 * free tier may use prompts to improve Google's models, so customer data is
 * kept off it unless GEMINI_ALLOW_CUSTOMER_DATA=true (set that only on a paid
 * Gemini plan with data-use terms that allow it).
 */
export function allowsCustomerData(provider: ProviderName): boolean {
  if (provider !== 'gemini') return true;
  return process.env.GEMINI_ALLOW_CUSTOMER_DATA === 'true';
}
