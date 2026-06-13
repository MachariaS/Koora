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
    defaultModel: 'llama-3.3-70b-versatile',
    fallbackModel: 'llama-3.1-8b-instant',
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
      return process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1';
    },
    apiKey: 'ollama',
    get defaultModel() {
      return process.env.OLLAMA_MODEL ?? 'llama3.3';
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
