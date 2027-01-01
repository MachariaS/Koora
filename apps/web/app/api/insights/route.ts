import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { canEdit, explainPoint, pointPrompt } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';
import { parseBody, insightsRequestSchema } from '@/lib/validation';
import {
  executeMetric,
  applyDashboardFilters,
  CUSTOM_CARD_PRESETS,
  detectAnomalies,
  getHeadcount,
  getMetricFields,
  ANOMALY_THRESHOLD_PCT,
  whyHidden,
  type DashboardFilters,
  type MetricConfig,
  type MetricFieldRegistry,
  type MetricFilter,
  type MetricResult,
  type AnomalyCandidate,
} from '@koora/analytics';
import { getAIClient, AIRateLimitError, AIAuthError, parseAIError, logPrompt, busyMessage } from '@platform/ai';
import type { ProviderName } from '@platform/ai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createOrgRedactor } from '@/lib/ai/privacy';
import { suggestMetric } from '@/lib/ai/suggestMetric';
import { DATE_WINDOW_LABELS } from '@/lib/widgets/metricFieldOptions';
import { rangeBound, type FilterValues } from '@/lib/widgets/query';
import type { WidgetInstance } from '@/lib/widgets/registry';

// ── Shared helpers ────────────────────────────────────────────────────────────

function aiErrorResponse(err: unknown, providerName: ProviderName): NextResponse {
  const parsed = parseAIError(err, providerName);
  if (parsed instanceof AIRateLimitError) {
    return NextResponse.json({ error: busyMessage(parsed) }, { status: 429 });
  }
  if (parsed instanceof AIAuthError) {
    return NextResponse.json({ error: 'AI provider is not configured correctly.' }, { status: 500 });
  }
  return NextResponse.json({ error: 'AI request failed.' }, { status: 502 });
}

function describeFilter(filter: MetricFilter, fields: MetricFieldRegistry): string {
  const label = fields[filter.field]?.label ?? filter.field;
  const value = filter.value;
  switch (filter.operator) {
    case 'equals':
      return `${label} is ${value}`;
    case 'not_equals':
      return `${label} is not ${value}`;
    case 'in':
      return `${label} is one of [${Array.isArray(value) ? value.join(', ') : value}]`;
    case 'not_in':
      return `${label} is not one of [${Array.isArray(value) ? value.join(', ') : value}]`;
    case 'contains':
      return `${label} contains "${value}"`;
    case 'greater_than':
      return `${label} is greater than ${value}`;
    case 'less_than':
      return `${label} is less than ${value}`;
    case 'between': {
      const [from, to] = Array.isArray(value) ? value : [undefined, undefined];
      return `${label} is between ${from} and ${to}`;
    }
    case 'is_null':
      return `${label} is empty`;
    case 'is_not_null':
      return `${label} is set`;
  }
}

function describeMetricConfig(config: MetricConfig, fields: MetricFieldRegistry): string {
  const fieldLabel = (fields[config.field]?.label ?? config.field).toLowerCase();

  let desc =
    config.aggregation === 'rate'
      ? `the percentage of "${fieldLabel}" matching${
          config.rateFilters.length ? ` (${config.rateFilters.map((f) => describeFilter(f, fields)).join(' and ')})` : ''
        }`
      : config.aggregation === 'ratio'
        ? `the ${config.measure ?? 'count'} of "${fieldLabel}"`
        : config.aggregation === 'distinct_count'
          ? `the number of different "${fieldLabel}" values`
          : `the ${config.aggregation} of "${fieldLabel}"`;

  if (config.filters.length) {
    desc += `, where ${config.filters.map((f) => describeFilter(f, fields)).join(' and ')}`;
  }
  if (config.aggregation === 'ratio' && config.denominator) {
    const d = config.denominator;
    desc += `, divided by the ${d.aggregation} of "${(fields[d.field]?.label ?? d.field).toLowerCase()}"`;
    if (d.filters.length) desc += ` where ${d.filters.map((f) => describeFilter(f, fields)).join(' and ')}`;
    if (config.percent) desc += ', × 100';
  }
  if (config.groupBy) {
    desc += `, grouped by ${(fields[config.groupBy]?.label ?? config.groupBy).toLowerCase()}`;
  }
  if (config.dimension) desc += `, grouped by ${config.dimension} (a dimension shared across datasets)`;
  if (config.splitBy) desc += `, then by ${(fields[config.splitBy]?.label ?? config.splitBy).toLowerCase()}`;
  if (config.dateLevel) desc += `, with dates grouped by ${config.dateLevel}`;
  if (config.dateField && config.dateWindow) {
    const windowLabel = DATE_WINDOW_LABELS[config.dateWindow] ?? config.dateWindow;
    desc += `, over ${windowLabel.toLowerCase()} (based on ${(fields[config.dateField]?.label ?? config.dateField).toLowerCase()})`;
  }
  return desc;
}

// ── Mode 1: explain ───────────────────────────────────────────────────────────

async function buildExplainSystemPrompt(
  organisationId: string,
  title: string,
  config: MetricConfig,
  result: MetricResult,
  fields: MetricFieldRegistry,
  deptBreakdown?: MetricResult['breakdown'],
  dashboard?: DashboardFilters,
): Promise<string> {
  const headcount = await getHeadcount(organisationId);

  const lines: string[] = [
    `Metric: "${title}"`,
    `Definition: ${describeMetricConfig(config, fields)}`,
    result.noData ? 'Current value: none, because no record in this period has one to measure' : `Current value: ${result.formattedValue} (raw: ${result.value})`,
  ];

  // Say what the dashboard filters did, so the explanation is about the number on screen.
  if (dashboard) {
    const applied = applyDashboardFilters(config, fields, dashboard);
    if (applied.config !== config) {
      lines.push(`Period shown: ${applied.config.dateFrom?.slice(0, 10)} to ${applied.config.dateTo?.slice(0, 10)} (replaces any period in the definition)`);
    }
    if (applied.departments) lines.push(`Only these departments: ${applied.departments.join(', ')}`);
    for (const f of applied.filters ?? []) lines.push(`Only where ${fields[f.field]?.label ?? 'a field'} is: ${f.values.join(', ')}`);
  }

  if (result.comparison) {
    const cmp = result.comparison;
    const vs = cmp.type === 'target' ? 'its target' : 'the previous period';
    lines.push(`Trend vs ${vs}: ${cmp.direction} ${Math.abs(cmp.changePercent)}% (previous value: ${cmp.previousValue})`);
  }

  if (result.breakdown?.length) {
    const groupLabel = fields[config.groupBy ?? '']?.label ?? 'category';
    lines.push(`Breakdown by ${groupLabel}: ${result.breakdown.map((b) => `${b.label}: ${b.value}`).join(', ')}`);
  }

  if (result.split?.cells.length) {
    const splitLabel = fields[config.splitBy ?? '']?.label ?? 'second category';
    // The largest cells say most; a full table would drown them.
    const cells = [...result.split.cells].sort((a, b) => b.value - a.value).slice(0, 30);
    lines.push(
      `Each group by ${splitLabel}${cells.length < result.split.cells.length ? ` (the ${cells.length} largest of ${result.split.cells.length})` : ''}: ${cells
        .map((c) => `${c.row}, ${c.column}: ${c.value}`)
        .join('; ')}`,
    );
  }

  for (const note of result.filterNotes ?? []) lines.push(`Note: ${note.detail}`);

  if (deptBreakdown?.length) {
    lines.push(`Breakdown by department: ${deptBreakdown.map((b) => `${b.label}: ${b.value}`).join(', ')}`);
  }

  lines.push(`Organisation size: ${headcount} active employees.`);

  return `You are an analytics assistant for Koora, a people analytics platform.
A user is looking at the metric below on their dashboard and clicked "Explain this".

${lines.join('\n')}

Write a concise explanation (2-4 sentences):
- Say whether this number looks high, low, or typical, with a brief rationale
- If a trend or breakdown is given, call out what's driving it
- End with one concrete, actionable suggestion if relevant
- Do not invent numbers that aren't provided above
- Tone: direct and confident, written for a senior HR leader`;
}

/** For metrics that aren't already grouped, pulls a department breakdown for extra AI context. */
async function getDeptBreakdown(
  organisationId: string,
  config: MetricConfig,
  fields: MetricFieldRegistry,
  dashboard?: DashboardFilters,
): Promise<MetricResult['breakdown']> {
  if (config.groupBy || config.dimension) return undefined;

  const model = fields[config.field]?.model;
  const deptField = model === 'employee' ? 'employee.department' : model === 'pipelineRole' ? 'pipelineRole.department' : undefined;
  if (!deptField) return undefined;

  const deptResult = await executeMetric(organisationId, { ...config, groupBy: deptField, comparison: undefined }, fields, undefined, dashboard);
  return deptResult.error ? undefined : deptResult.breakdown;
}

async function handleExplain(
  organisationId: string,
  userId: string,
  body: { cardId?: string; layoutId?: string; point?: string; filters?: Pick<FilterValues, 'from' | 'to' | 'departments' | 'filters'> },
): Promise<NextResponse> {
  if (!body.cardId) {
    return NextResponse.json({ error: 'cardId is required for "explain" mode.' }, { status: 422 });
  }

  const layout = body.layoutId
    ? await prisma.dashboardLayout.findFirst({ where: { id: body.layoutId, organisationId } })
    : await prisma.dashboardLayout.findFirst({
        where: { createdByUserId: userId, organisationId },
        orderBy: { updatedAt: 'desc' },
      });

  if (!layout) return NextResponse.json({ error: 'Dashboard layout not found.' }, { status: 404 });

  const widgets = ((layout.layoutConfig as { widgets?: WidgetInstance[] } | null)?.widgets) ?? [];
  const widget = widgets.find((w) => w.id === body.cardId);
  if (!widget) return NextResponse.json({ error: 'Card not found on this layout.' }, { status: 404 });

  let config: MetricConfig;
  let title: string;
  if (widget.config?.metricConfig) {
    config = widget.config.metricConfig;
    title = widget.config.title ?? 'Custom Metric';
  } else {
    const metricKey = widget.config?.metricKey ?? 'active-headcount';
    const preset = CUSTOM_CARD_PRESETS[metricKey];
    if (!preset) {
      return NextResponse.json({ error: `This card's metric ("${metricKey}") can't be explained.` }, { status: 400 });
    }
    config = preset.config;
    title = preset.label;
  }

  const fields = await getMetricFields(organisationId);
  // The same filters as the card, unless it opted out of them.
  const dashboard: DashboardFilters | undefined =
    body.filters && !widget.config?.ignoreFilters
      ? {
          from: rangeBound(body.filters.from, 'from') ?? undefined,
          to: rangeBound(body.filters.to, 'to') ?? undefined,
          departments: body.filters.departments,
          filters: body.filters.filters,
        }
      : undefined;
  if (body.point) return handleExplainPoint(organisationId, title, config, body.point, fields, dashboard);

  const result = await executeMetric(organisationId, config, fields, undefined, dashboard);
  const problem = result.error ?? whyHidden(result);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const deptBreakdown = await getDeptBreakdown(organisationId, config, fields, dashboard);
  const [systemPrompt, redactor] = await Promise.all([
    buildExplainSystemPrompt(organisationId, title, config, result, fields, deptBreakdown, dashboard),
    createOrgRedactor(organisationId),
  ]);

  // F1.5: filter values and labels may name people; the model sees tokens only.
  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: 'Explain this metric.' },
  ]);

  let provider: ReturnType<typeof getAIClient>['provider'] | undefined;
  try {
    const ai = getAIClient({ containsCustomerData: true });
    provider = ai.provider;
    logPrompt('insights.explain', provider.name, messages);
    const completion = await ai.client.chat.completions.create({
      model: provider.defaultModel,
      max_tokens: 350,
      messages,
    });

    return NextResponse.json({
      explanation: redactor.restore(completion.choices[0]?.message?.content?.trim() ?? ''),
      value: result.value,
      formattedValue: result.formattedValue,
      comparison: result.comparison,
    });
  } catch (err) {
    return aiErrorResponse(err, provider?.name ?? 'groq');
  }
}

/** One bar or point (D3.2). The numbers are Koora's own, so they are sent back even when the AI cannot word them. */
async function handleExplainPoint(
  organisationId: string,
  title: string,
  config: MetricConfig,
  label: string,
  fields: MetricFieldRegistry,
  dashboard?: DashboardFilters,
): Promise<NextResponse> {
  const answer = await explainPoint(organisationId, config, label, fields, dashboard);
  if (!answer.ok) return NextResponse.json({ error: answer.error }, { status: 400 });
  const point = answer.explanation;

  const redactor = await createOrgRedactor(organisationId);
  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    { role: 'system', content: pointPrompt(title, point) },
    { role: 'user', content: 'What changed here?' },
  ]);
  try {
    const { client, provider } = getAIClient({ containsCustomerData: true });
    logPrompt('insights.explain_point', provider.name, messages);
    const completion = await client.chat.completions.create({ model: provider.defaultModel, max_tokens: 350, messages });
    return NextResponse.json({ point, explanation: redactor.restore(completion.choices[0]?.message?.content?.trim() ?? '') });
  } catch (err) {
    console.error('insights.explain_point', err instanceof Error ? err.message : 'AI request failed');
    return NextResponse.json({ point, explanation: '' });
  }
}

// ── Mode 2: suggest ───────────────────────────────────────────────────────────

async function handleSuggest(organisationId: string, body: { prompt?: string }): Promise<NextResponse> {
  if (!body.prompt) {
    return NextResponse.json({ error: 'prompt is required for "suggest" mode.' }, { status: 422 });
  }
  const result = await suggestMetric(organisationId, body.prompt);
  if ('aiError' in result) return aiErrorResponse(result.aiError, result.provider);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 502 });
  return NextResponse.json({ metricConfig: result.metricConfig, title: result.title, preview: result.preview });
}

// ── Mode 3: anomaly ──────────────────────────────────────────────────────────

async function handleAnomaly(organisationId: string, userId: string): Promise<NextResponse> {
  const layouts = await prisma.dashboardLayout.findMany({
    where: { createdByUserId: userId, organisationId },
    select: { layoutConfig: true },
  });

  const extraCandidates: AnomalyCandidate[] = [];
  for (const layout of layouts) {
    const widgets = ((layout.layoutConfig as { widgets?: WidgetInstance[] } | null)?.widgets) ?? [];
    for (const widget of widgets) {
      const metricConfig = widget.config?.metricConfig;
      if (metricConfig) {
        extraCandidates.push({ key: widget.id, label: widget.config?.title ?? 'Custom card', config: metricConfig });
      }
    }
  }

  const anomalies = await detectAnomalies(organisationId, extraCandidates);
  return NextResponse.json({ anomalies, threshold: ANOMALY_THRESHOLD_PCT });
}

// ── POST /api/insights ───────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked to this account.' }, { status: 400 });
  }

  const parsed = await parseBody(request, insightsRequestSchema);
  if ('error' in parsed) return parsed.error;

  switch (parsed.data.type) {
    case 'explain':
      return handleExplain(user.organisationId, user.id, parsed.data);
    case 'suggest':
      // Suggesting a card builds the dashboard; explaining one only reads it (O3).
      if (!canEdit(user.role)) return viewerForbidden();
      return handleSuggest(user.organisationId, parsed.data);
    case 'anomaly':
      return handleAnomaly(user.organisationId, user.id);
  }
}
