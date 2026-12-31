/**
 * Runs "Build a metric" against the real AI provider and one organisation's
 * data, read only. Use it after a change, not in CI: each prompt is one or two
 * live calls and counts towards the provider's daily limit.
 *
 *   ORG_ID=<id> DATABASE_URL=... GROQ_API_KEY=... pnpm --filter web exec tsx scripts/check-metric-suggest.ts ["prompt" ...]
 *
 * Prints whether each prompt produced a preview, its value and how long it
 * took. It never prints names or other record values.
 */
import { suggestMetric } from '@/lib/ai/suggestMetric';

const DEFAULT_PROMPTS = [
  'Count of leavers',
  'Percentage of active employees who are contractors',
];

async function main() {
  const organisationId = process.env.ORG_ID;
  if (!organisationId) throw new Error('Set ORG_ID to the organisation to test against.');
  const prompts = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_PROMPTS;

  for (const prompt of prompts) {
    const started = Date.now();
    const result = await suggestMetric(organisationId, prompt);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.ok) {
      const { field, aggregation, measure } = result.metricConfig;
      console.log(`PASS  "${prompt}" → ${result.preview.formattedValue}  (${aggregation}${measure ? `/${measure}` : ''} of ${field}, ${seconds}s)`);
    } else if ('aiError' in result) {
      const err = result.aiError as { status?: number; message?: string };
      console.log(`FAIL  "${prompt}" → AI error ${err.status ?? ''} ${String(err.message ?? '').slice(0, 120)}  (${seconds}s)`);
    } else {
      console.log(`FAIL  "${prompt}" → ${result.error}  (${seconds}s)`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
