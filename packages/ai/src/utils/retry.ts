import { AIRateLimitError } from '../errors';

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryOn?: (error: unknown) => boolean;
}

function defaultRetryOn(error: unknown): boolean {
  return error instanceof AIRateLimitError;
}

function computeDelay(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const exponential = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.random() * 1000;
  return Math.min(exponential + jitter, maxDelayMs);
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 10000;
  const retryOn = options.retryOn ?? defaultRetryOn;

  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt === maxAttempts - 1 || !retryOn(error)) {
        throw error;
      }

      let delayMs: number;
      if (error instanceof AIRateLimitError && error.retryAfterMs) {
        delayMs = Math.min(error.retryAfterMs, maxDelayMs);
      } else {
        delayMs = computeDelay(attempt, baseDelayMs, maxDelayMs);
      }

      console.log(`[ai/retry] attempt ${attempt + 1}/${maxAttempts} failed, retrying in ${Math.round(delayMs)}ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}
