import type { ProviderConfig } from '../providers';

const CHARS_PER_TOKEN = 4;
const BUFFER_FACTOR = 1.1;

export function estimateTokens(text: string): number {
  return Math.ceil((text.length / CHARS_PER_TOKEN) * BUFFER_FACTOR);
}

type AnyMessage = {
  role: string;
  content?: string | null | Array<{ type: string; text?: string }>;
};

export function willExceedContext(
  messages: AnyMessage[],
  provider: ProviderConfig,
  reserveForOutput = 1000,
): boolean {
  const total = messages.reduce((sum, m) => {
    const text = Array.isArray(m.content)
      ? m.content.map((p) => p.text ?? '').join('')
      : (m.content ?? '');
    return sum + estimateTokens(text);
  }, 0);
  return total + reserveForOutput > provider.maxContextTokens;
}
