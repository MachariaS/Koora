/**
 * Runs the Ask Koora agent against the real AI provider and one
 * organisation's data, read only: nothing is proposed or saved. Use it after a
 * change, not in CI: each run is three or four live calls and counts towards
 * the provider's daily limit.
 *
 *   ORG_ID=<id> DATABASE_URL=... GROQ_API_KEY=... pnpm --filter web exec tsx scripts/check-agent.ts [runs] ["request"]
 *
 * By default it sends the K4 "done when" request five times, a minute apart,
 * on an empty dashboard with the same 50-second deadline as the route. It
 * prints whether a chart was previewed, the steps, tokens (and how many the
 * provider served from its cache) and the time.
 */
import type OpenAI from 'openai';
import { runAgent } from '@koora/agent';
import { getAIClient } from '@platform/ai';
import { createOrgRedactor } from '@/lib/ai/privacy';

const DEFAULT_REQUEST = 'Add a bar chart of leavers by department for the last 12 months';

async function main() {
  const organisationId = process.env.ORG_ID;
  if (!organisationId) throw new Error('Set ORG_ID to the organisation to test against.');
  const runs = Number(process.argv[2] ?? 5);
  const prompt = process.argv[3] ?? DEFAULT_REQUEST;
  const redactor = await createOrgRedactor(organisationId);
  const { client, provider } = getAIClient({ containsCustomerData: true });

  let passed = 0;
  for (let run = 1; run <= runs; run++) {
    // A minute apart, like separate people asking: the provider's limit is per minute.
    if (run > 1) await new Promise((r) => setTimeout(r, 60_000));
    const usage = { prompt: 0, cached: 0, completion: 0, calls: 0 };
    const counting = {
      chat: {
        completions: {
          create: async (...args: Parameters<OpenAI['chat']['completions']['create']>) => {
            const res = (await client.chat.completions.create(...args)) as OpenAI.Chat.Completions.ChatCompletion;
            usage.calls++;
            usage.prompt += res.usage?.prompt_tokens ?? 0;
            usage.completion += res.usage?.completion_tokens ?? 0;
            usage.cached += (res.usage as { prompt_tokens_details?: { cached_tokens?: number } } | undefined)?.prompt_tokens_details?.cached_tokens ?? 0;
            return res;
          },
        },
      },
    } as unknown as OpenAI;

    const started = Date.now();
    try {
      const result = await runAgent({
        organisationId,
        prompt,
        layout: { widgets: [] },
        client: counting,
        model: provider.defaultModel,
        provider: provider.name,
        redactor,
        deadline: started + 50_000,
      });
      const seconds = (Date.now() - started) / 1000;
      const added = result.layoutAfter.widgets.map((w) => {
        const c = w.config as { visual?: { chart?: string }; metricConfig?: { groupBy?: string; dateWindow?: string; dateField?: string } };
        return `${w.widgetType}${c.visual?.chart ? ` ${c.visual.chart}` : ''}${c.metricConfig ? ` (${c.metricConfig.dateField ?? 'no date'} ${c.metricConfig.dateWindow ?? ''}, by ${c.metricConfig.groupBy ?? 'nothing'})` : ''}`;
      });
      const ok = result.stopReason === 'done' && added.length > 0 && seconds < 60;
      if (ok) passed++;
      console.log(`${ok ? 'PASS' : 'FAIL'}  run ${run}: ${seconds.toFixed(1)}s, ${result.steps} steps, ${result.stopReason}`);
      console.log(`      added: ${added.join('; ') || 'nothing'}`);
      console.log(`      tools: ${result.calls.map((c) => `${c.name}${c.error ? ` (error: ${c.error.slice(0, 140)})` : ''}`).join(', ')}`);
      console.log(`      tokens: ${usage.prompt} in (${usage.cached} cached) + ${usage.completion} out over ${usage.calls} calls, ${Math.round((usage.prompt + usage.completion) / Math.max(1, usage.calls))} a call`);
      console.log(`      says: ${redactor.redact(result.message).slice(0, 200)}`);
    } catch (err) {
      const e = err as { status?: number; message?: string; retryAfterMs?: number };
      console.log(`FAIL  run ${run}: ${e.status ?? ''} ${String(e.message ?? err).slice(0, 300)}${e.retryAfterMs ? ` (retry after ${e.retryAfterMs} ms)` : ''} after ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  }
  console.log(`\n${passed} of ${runs} passed`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
