import type { ProviderName } from './providers';

export class AIProviderError extends Error {
  readonly provider: ProviderName | 'unknown';
  readonly statusCode: number | undefined;

  constructor(message: string, provider: ProviderName | 'unknown', statusCode?: number) {
    super(message);
    this.name = 'AIProviderError';
    this.provider = provider;
    this.statusCode = statusCode;
  }
}

export class AIRateLimitError extends AIProviderError {
  readonly retryAfterMs: number | undefined;

  constructor(
    message: string,
    provider: ProviderName | 'unknown',
    retryAfterMs?: number,
  ) {
    super(message, provider, 429);
    this.name = 'AIRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class AIContextLengthError extends AIProviderError {
  constructor(message: string, provider: ProviderName | 'unknown') {
    super(message, provider, 400);
    this.name = 'AIContextLengthError';
  }
}

export class AIAuthError extends AIProviderError {
  constructor(message: string, provider: ProviderName | 'unknown', statusCode: 401 | 403) {
    super(message, provider, statusCode);
    this.name = 'AIAuthError';
  }
}

export function parseAIError(error: unknown, provider: ProviderName | 'unknown' = 'unknown'): AIProviderError {
  if (error instanceof AIProviderError) return error;

  const err = error as Record<string, unknown>;
  const status = (err?.status ?? err?.statusCode) as number | undefined;
  const message = (err?.message as string) ?? 'Unknown AI error';

  if (status === 429) {
    const retryAfter = err?.headers as Record<string, string> | undefined;
    const retryAfterSec = retryAfter?.['retry-after'];
    const retryAfterMs = retryAfterSec ? parseInt(retryAfterSec) * 1000 : undefined;
    return new AIRateLimitError(message, provider, retryAfterMs);
  }

  if (status === 401 || status === 403) {
    return new AIAuthError(message, provider, status as 401 | 403);
  }

  if (
    status === 400 &&
    (message.includes('context') || message.includes('token') || message.includes('length'))
  ) {
    return new AIContextLengthError(message, provider);
  }

  if (status === 503) {
    return new AIProviderError(message, provider, 503);
  }

  return new AIProviderError(message, provider, status);
}
