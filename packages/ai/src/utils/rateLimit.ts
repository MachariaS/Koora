import type { ProviderConfig } from '../providers';

class RateLimitTracker {
  private requestLog: Map<string, number[]> = new Map();

  canMakeRequest(provider: ProviderConfig): boolean {
    return this.getWaitTimeMs(provider) === 0;
  }

  recordRequest(providerName: string): void {
    const now = Date.now();
    const log = this.requestLog.get(providerName) ?? [];
    log.push(now);
    this.requestLog.set(providerName, log);
  }

  getWaitTimeMs(provider: ProviderConfig): number {
    const now = Date.now();
    const windowMs = 60_000;
    const log = this.requestLog.get(provider.name) ?? [];

    const recent = log.filter((ts) => now - ts < windowMs);
    this.requestLog.set(provider.name, recent);

    if (recent.length < provider.requestsPerMinute) return 0;

    const oldest = recent[0]!;
    const waitUntil = oldest + windowMs;
    return Math.max(0, waitUntil - now);
  }
}

export const rateLimitTracker = new RateLimitTracker();
