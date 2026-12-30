export type ProviderName = 'groq' | 'gemini' | 'ollama';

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
  ollama: {
    name: 'ollama',
    get baseURL() {
      return process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1';
    },
    // Ollama itself has no keys. Behind a tunnel, the gate in front of it checks
    // this one (scripts/ollama-gate), so the model is not open to the internet.
    get apiKey() {
      return process.env.OLLAMA_API_KEY || 'ollama';
    },
    get defaultModel() {
      return process.env.OLLAMA_MODEL || 'llama3.3';
    },
    maxContextTokens: 32768,
    requestsPerMinute: 999,
    requestsPerDay: 999999,
    supportsStreaming: true,
    supportsSystemPrompt: true,
  },
};

export function getActiveProviderName(): ProviderName {
  const val = process.env.AI_PROVIDER ?? 'groq';
  if (val === 'groq' || val === 'gemini' || val === 'ollama') return val;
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
