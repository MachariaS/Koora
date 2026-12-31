/**
 * Runs Ask Koora against the real AI provider and one organisation's data,
 * read only. Use it after a change, not in CI: each question is two or three
 * live calls and counts towards the provider's daily limit.
 *
 *   ORG_ID=<id> DATABASE_URL=... GROQ_API_KEY=... pnpm --filter web exec tsx scripts/check-ask.ts ["question" ...]
 *
 * The dashboard is taken to show the last 90 days, so a question that names
 * its own period shows whether that period wins. Prints the answer with names
 * replaced by tokens, the metrics it ran, the steps, tokens and time.
 */
import { getAIClient } from '@platform/ai';
import { createOrgRedactor } from '@/lib/ai/privacy';
import { askKoora } from '@/lib/ai/askKoora';

const DEFAULT_QUESTIONS = ['How many people left in the last 12 months, and from which departments?'];

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function main() {
  const organisationId = process.env.ORG_ID;
  if (!organisationId) throw new Error('Set ORG_ID to the organisation to test against.');
  const questions = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_QUESTIONS;
  const today = new Date();
  const from = new Date(today.getTime() - 90 * 86_400_000);
  const view = { preset: '90d' as const, from: iso(from), to: iso(today), departments: [], months: 3 };

  const redactor = await createOrgRedactor(organisationId);
  const { client, provider } = getAIClient({ containsCustomerData: true });

  for (const question of questions) {
    const started = Date.now();
    try {
      const result = await askKoora({ organisationId, question, history: [], view, client, model: provider.defaultModel, provider: provider.name, redactor });
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`Q  ${question}`);
      console.log(`A  ${redactor.redact(result.message)}`);
      for (const call of result.calls) {
        // run_metric takes the period and breakdown inside metricConfig or beside it.
        const args = call.args as { metricConfig?: Record<string, unknown>; field?: string } & Record<string, unknown>;
        const c = args.metricConfig ? { ...args.metricConfig, ...args } : undefined;
        const shown = c ? `${c.aggregation} ${c.field}${c.dateField ? ` by ${c.dateField} ${c.dateWindow}` : ''}${c.groupBy ? ` grouped by ${c.groupBy}` : ''}` : (args.field ?? '');
        console.log(`   ${call.name}(${shown})${call.error ? ` error: ${call.error}` : ''}`);
      }
      console.log(`   ${result.steps} steps, ${result.tokensUsed} tokens, ${seconds}s\n`);
    } catch (err) {
      const e = err as { status?: number; message?: string; retryAfterMs?: number };
      console.log(`FAIL  ${question} → ${e.status ?? ''} ${String(e.message ?? err).slice(0, 160)}${e.retryAfterMs ? ` (retry after ${e.retryAfterMs} ms)` : ''}\n`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
