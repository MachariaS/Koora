export { getAIClient, getClientForProvider, clearClientCache } from './client';
export type { AIClientOptions } from './client';
export {
  createRedactor,
  redactSampleValues,
  looksLikePersonName,
  logPrompt,
} from './privacy';
export type { Redactor, RedactorOptions, StreamRestorer, TokenKind } from './privacy';
export { MODELS, getModel } from './models';
export {
  AIProviderError,
  AIRateLimitError,
  AIContextLengthError,
  AIAuthError,
  parseAIError,
  busyMessage,
} from './errors';
export { withRetry } from './utils/retry';
export type { RetryOptions } from './utils/retry';
export { rateLimitTracker } from './utils/rateLimit';
export { estimateTokens, willExceedContext } from './utils/tokens';
export { withFallback, callWithFallback } from './fallback';
export type { CallWithFallbackParams } from './fallback';
export {
  PROVIDERS,
  getActiveProvider,
  getActiveProviderName,
  allowsCustomerData,
} from './providers';
export type { ProviderConfig, ProviderName } from './providers';
export { runToolLoop, DEFAULT_MAX_STEPS, DEFAULT_TOKEN_BUDGET } from './toolLoop';
export type { LoopTool, ToolCallRecord, ToolLoopResult, ToolLoopStopReason, RunToolLoopParams } from './toolLoop';
