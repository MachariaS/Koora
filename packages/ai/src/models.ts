import { getActiveProviderName } from './providers';

export const MODELS = {
  groq: {
    DEFAULT: 'llama-3.3-70b-versatile',
    FAST: 'llama-3.1-8b-instant',
  },
  gemini: {
    DEFAULT: 'gemini-2.5-flash',
    FAST: 'gemini-2.0-flash-lite',
  },
  ollama: {
    get DEFAULT() {
      return process.env.OLLAMA_MODEL ?? 'llama3.3';
    },
    get FAST() {
      return process.env.OLLAMA_FAST_MODEL ?? 'llama3.1';
    },
  },
} as const;

export function getModel(tier: 'default' | 'fast'): string {
  const provider = getActiveProviderName();
  const key = tier === 'fast' ? 'FAST' : 'DEFAULT';
  return MODELS[provider][key];
}
