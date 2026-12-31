import { PROVIDERS, getActiveProviderName } from './providers';

export const MODELS = {
  groq: {
    get DEFAULT() {
      return PROVIDERS.groq.defaultModel;
    },
    get FAST() {
      return PROVIDERS.groq.fallbackModel!;
    },
  },
  gemini: {
    DEFAULT: 'gemini-2.5-flash',
    FAST: 'gemini-2.0-flash-lite',
  },
  mistral: {
    get DEFAULT() {
      return PROVIDERS.mistral.defaultModel;
    },
    get FAST() {
      return PROVIDERS.mistral.fallbackModel!;
    },
  },
} as const;

export function getModel(tier: 'default' | 'fast'): string {
  const provider = getActiveProviderName();
  const key = tier === 'fast' ? 'FAST' : 'DEFAULT';
  return MODELS[provider][key];
}
