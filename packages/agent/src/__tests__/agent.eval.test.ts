// Live check of the F2.1 "done when" against a real model. Skipped unless
// AGENT_EVAL=1 and a test database are set; it sends only fixture data.
//
//   AGENT_EVAL=1 TEST_DATABASE_URL=… GROQ_API_KEY=… pnpm --filter @koora/agent exec vitest run agent.eval

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { createRedactor, getAIClient } from '@platform/ai';
import { seedAnalyticsOrg } from '../../../analytics/src/__tests__/fixtures';
import { runAgent } from '../agent';
import { applyLayoutItems } from '../layout';

const enabled = hasTestDatabase && process.env.AGENT_EVAL === '1';

describe.skipIf(!enabled)('agent eval (live model)', () => {
  let orgId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
  });

  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('builds a recruitment dashboard with at least 5 relevant widgets', async () => {
    const { client, provider } = getAIClient({ containsCustomerData: true });
    const result = await runAgent({
      organisationId: orgId,
      prompt: 'Build a recruitment dashboard for the last 90 days',
      layout: { widgets: [] },
      client,
      model: provider.defaultModel,
      provider: provider.name,
      redactor: createRedactor(),
      onToolCall: (c) => console.log(`[eval] ${c.name}${c.error ? ` ✗ ${c.error}` : ''}`),
    });

    const layout = applyLayoutItems({ widgets: [] }, result.items);
    console.log('[eval] widgets:', layout.widgets.map((w) => `${w.widgetType}${w.config.title ? ` (${w.config.title})` : ''}`));
    console.log('[eval] message:', result.message, `| steps ${result.steps}, tokens ${result.tokensUsed}, ${result.stopReason}`);

    const recruitment = new Set([
      'kpi-hires',
      'kpi-time-to-fill',
      'kpi-offer-acceptance',
      'chart-pipeline-funnel',
      'chart-hires-vs-attrition',
      'table-open-roles',
      'table-recent-hires',
      'custom-card',
    ]);
    expect(layout.widgets.filter((w) => recruitment.has(w.widgetType)).length).toBeGreaterThanOrEqual(5);
  }, 120_000);
});
