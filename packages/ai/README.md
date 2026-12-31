# @platform/ai

Provider-agnostic AI layer for Koora. One OpenAI SDK client, three providers,
one environment variable to switch between them.

## Providers

| Provider | Tier      | RPM | RPD    | Context  | Primary use             |
|----------|-----------|-----|--------|----------|-------------------------|
| Groq     | Free      | 30  | 14,400 | 32k      | Primary (fast LPU)      |
| Gemini   | Free      | 10  | 250    | 1M       | Fallback / large docs   |
| Mistral  | Free      | 60  | —      | 128k     | Agent-sized prompts; Groq behind it |

## Switching providers

Set one env var — zero code changes:

```bash
AI_PROVIDER=groq   # default
AI_PROVIDER=gemini
AI_PROVIDER=mistral
```

## Rate limit and fallback behaviour

- All requests go through the active provider first.
- The in-memory `RateLimitTracker` checks whether making a request now would
  exceed the provider's RPM limit. If so, the caller should wait
  (`rateLimitTracker.getWaitTimeMs(provider)` ms) before retrying.
- When `AI_PROVIDER=groq` (or unset), `callWithFallback()` automatically retries
  failed requests on Gemini when Groq returns 429 or 503.
- When `AI_PROVIDER=mistral`, a call that times out (30 s), is rate-limited or
  hits a Mistral error is sent to Groq with Groq's model of the same tier. A
  wrong key or a bad request is not hidden this way.
- `withRetry()` wraps any async function with exponential backoff + jitter.
  Default: 3 attempts, 1 s base delay, 10 s max, retry only on `AIRateLimitError`.

## Use cases

### Column mapping (worker)

Called during the `parseImport` job to suggest canonical HR field names for
unknown CSV/XLSX columns.

```typescript
import { suggestColumnMappings } from '../lib/ai/columnMapper';

const mappings = await suggestColumnMappings({
  sourceColumns: [{ name: 'hire_dt', sampleValues: ['2023-01-15'] }],
  organisationId: 'org-abc',
});
// → [{ sourceField: 'hire_dt', canonicalField: 'startDate', confidence: 0.95, reasoning: '...' }]
```

Batches columns in groups of 50. On JSON parse failure returns `confidence: 0`
rather than throwing.

### Copilot chat (web API)

`POST /api/copilot` streams an SSE response.

Request:
```json
{ "message": "What is the current headcount?", "conversationHistory": [] }
```

SSE events:
- `{"type":"chunk","content":"..."}` — streamed text fragment
- `{"type":"action","action":"add_widget","widgetType":"kpi-headcount","config":{}}` — widget shortcut
- `{"type":"done"}` — stream complete
- `{"type":"error","message":"AI is busy, try again in a moment"}` — rate limited

## Estimated free-tier capacity (monthly)

**Groq** (14,400 req/day × 30 days = 432,000 req/month):
- Column mapping: ~5 columns/import → 86,400 imports/month before quota
- Copilot: at 20 msgs/user/day with 100 active users → 60,000 msgs/month, well within limit

**Gemini** (250 req/day × 30 days = 7,500 req/month):
- Used as fallback only; at typical 2% fallback rate from Groq rate limits,
  ~1,200 fallback calls/month — leaves ample headroom

At typical Koora usage (under 500 active users, under 200 imports/day), both
providers stay within free tier with margin to spare.

## Adding a new provider

1. Add an entry to `PROVIDERS` in [src/providers.ts](src/providers.ts) with the
   provider's `ProviderConfig` (baseURL, apiKey, rate limits, model names).
2. Extend the `ProviderName` union type to include the new name.
3. Update `getActiveProviderName()` to accept the new value.
4. Add model constants to [src/models.ts](src/models.ts) under the new provider key.
5. Set `AI_PROVIDER=<new-provider>` and run `pnpm test:ai` to smoke-test.
