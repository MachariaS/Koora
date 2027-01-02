// Explain and improve (F2.4). explain_change breaks a change down by
// department, location and month and names the biggest contributors;
// audit_dashboard finds duplicate, mismatched, comparison-less and empty
// widgets and says which tool call fixes each. Both read aggregates only, and
// both leave changes to the existing widget tools so they go through preview.

import { z } from 'zod';
import { prisma } from '@koora/db';
import {
  CUSTOM_CARD_PRESETS,
  METRIC_FIELDS,
  modelOfFieldKey,
  executeMetric,
  getHeadcount,
  isDatasetModel,
  metricConfigSchema,
  whyHidden,
  type CoreModel,
  type MetricConfig,
  type MetricResult,
} from '@koora/analytics';
import type { LoopTool } from '@platform/ai';
import { compactVisual } from './visual';
import { WIDGET_REGISTRY, type LayoutConfig, type WidgetConfig, type WidgetInstance } from './widgets';
import { widgetLabel } from './layout';
import type { AgentContext } from './tools';

const DAY_MS = 86_400_000;

// ── explain_change ───────────────────────────────────────────────────────────

const HIRES: MetricConfig = { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], dateField: 'employee.startDate' };
const LEAVERS: MetricConfig = { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], dateField: 'employee.endDate' };

/** Dimensions a change is broken down by, per dataset. People are never a dimension. */
const DIMENSIONS: Record<CoreModel, string[]> = {
  employee: ['employee.department', 'employee.location'],
  pipelineRole: ['pipelineRole.department'],
  application: ['application.source', 'application.stage'],
  offer: [],
};

const PERIOD_WINDOWS = { 30: 'last_30', 90: 'last_90', 365: 'last_365' } as const;
export type PeriodDays = keyof typeof PERIOD_WINDOWS;

export interface ChangeRow {
  label: string;
  change: number;
  /** For headcount: joined and left. Otherwise: current and previous. */
  values: Record<string, number>;
}

export interface ChangeExplanation {
  metric: string;
  period: { days: number; from: string; to: string; previousFrom: string };
  current: number;
  previous: number;
  change: number;
  changePercent: number | null;
  breakdowns: Array<{ dimension: string; label: string; rows: ChangeRow[] }>;
  topContributors: Array<{ dimension: string; label: string; change: number }>;
  months: Array<{ month: string; value: number }>;
  /** A widget showing the change, ready to pass to add_widget if the person wants it pinned. */
  pinWidget: { widgetType: string; config: Record<string, unknown> };
}

export const explainInputSchema = z.object({
  metric: z
    .enum(['headcount', 'hires', 'leavers'])
    .optional()
    .describe('A built-in measure. Headcount change is explained as people who joined minus people who left.'),
  metricKey: z.string().optional().describe('A preset or approved metric key from list_metrics; it needs a date field'),
  metricConfig: metricConfigSchema.optional().describe('A metric with a dateField'),
  periodDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90).describe('Compare the last N days with the N days before'),
});
export type ExplainInput = z.infer<typeof explainInputSchema>;

const iso = (d: Date) => d.toISOString();
const day = (d: Date) => d.toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

function windowed(base: MetricConfig, from: Date, to: Date, groupBy?: string): MetricConfig {
  const { comparison: _c, groupBy: _g, dimension: _d, splitBy: _s, dateLevel: _l, ...rest } = base;
  return { ...rest, dateWindow: 'custom', dateFrom: iso(from), dateTo: iso(to), ...(groupBy ? { groupBy } : {}) };
}

async function run(organisationId: string, config: MetricConfig): Promise<MetricResult> {
  const result = await executeMetric(organisationId, config);
  const problem = result.error ?? whyHidden(result);
  if (problem) throw new Error(problem);
  return result;
}

function asMap(result: MetricResult): Map<string, number> {
  return new Map((result.breakdown ?? []).map((b) => [b.label, b.value]));
}

function monthBuckets(now: Date, count: number): Array<{ start: Date; end: Date; label: string }> {
  const buckets = [];
  for (let i = count - 1; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1));
    const end = i === 0 ? now : new Date(next.getTime() - 1);
    buckets.push({ start, end, label: start.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) });
  }
  return buckets;
}

function resolveBase(ctx: Pick<AgentContext, 'orgMetrics'>, input: ExplainInput): { name: string; config: MetricConfig } {
  if (input.metricConfig) return { name: 'Custom metric', config: metricConfigSchema.parse(input.metricConfig) };
  if (input.metricKey) {
    const approved = ctx.orgMetrics.find((m) => m.key === input.metricKey);
    const preset = CUSTOM_CARD_PRESETS[input.metricKey];
    const found = approved ? { name: approved.name, config: approved.config } : preset ? { name: preset.label, config: preset.config } : null;
    if (!found) throw new Error(`Unknown metricKey "${input.metricKey}".`);
    return found;
  }
  return input.metric === 'leavers' ? { name: 'Leavers', config: LEAVERS } : { name: 'Hires', config: HIRES };
}

/** Breaks the change in a metric over the last N days down by dimension and month. */
export async function explainChange(
  ctx: Pick<AgentContext, 'organisationId' | 'orgMetrics'>,
  input: ExplainInput,
  now: Date = new Date(),
): Promise<ChangeExplanation> {
  const { organisationId } = ctx;
  const days = input.periodDays;
  const from = new Date(now.getTime() - days * DAY_MS);
  const previousFrom = new Date(from.getTime() - days * DAY_MS);
  const isHeadcount = input.metric === 'headcount' && !input.metricKey && !input.metricConfig;
  const months = monthBuckets(now, days === 365 ? 12 : 6);

  let name: string;
  let current: number;
  let previous: number;
  let breakdowns: ChangeExplanation['breakdowns'];
  let monthValues: ChangeExplanation['months'];
  let pinWidget: ChangeExplanation['pinWidget'];

  if (isHeadcount) {
    name = 'Headcount';
    [current, previous] = await Promise.all([getHeadcount(organisationId, now), getHeadcount(organisationId, from)]);
    breakdowns = await Promise.all(
      DIMENSIONS.employee.map(async (dimension) => {
        const [joined, left] = await Promise.all([
          run(organisationId, windowed(HIRES, from, now, dimension)).then(asMap),
          run(organisationId, windowed(LEAVERS, from, now, dimension)).then(asMap),
        ]);
        const labels = new Set([...joined.keys(), ...left.keys()]);
        const rows = [...labels].map((label) => {
          const j = joined.get(label) ?? 0;
          const l = left.get(label) ?? 0;
          return { label, change: j - l, values: { joined: j, left: l } };
        });
        return { dimension, label: METRIC_FIELDS[dimension].label, rows };
      }),
    );
    monthValues = await Promise.all(months.map(async (m) => ({ month: m.label, value: await getHeadcount(organisationId, m.end) })));
    pinWidget = { widgetType: 'chart-hires-vs-attrition', config: { dateRange: days === 365 ? '12m' : '90d' } };
  } else {
    const base = resolveBase(ctx, input);
    name = base.name;
    const config = base.config;
    if (!config.dateField) {
      throw new Error(`"${name}" has no date field, so it cannot be compared over time. Use a metric with a dateField, or metric "headcount".`);
    }
    const [cur, prev] = await Promise.all([
      run(organisationId, windowed(config, from, now)),
      run(organisationId, windowed(config, previousFrom, from)),
    ]);
    current = cur.value ?? 0;
    previous = prev.value ?? 0;
    // A custom field (F3.1) is not in METRIC_FIELDS: its dataset comes from its key.
    const model = modelOfFieldKey(config.field);
    if (!model) throw new Error(`"${name}" measures an unknown field.`);
    // A ratio across two datasets (F3.4) has no shared dimension to break down by.
    const crossDataset = config.aggregation === 'ratio' && config.denominator && modelOfFieldKey(config.denominator.field) !== model;
    breakdowns = await Promise.all(
      // A custom dataset (F3.2) has no standard dimensions.
      (crossDataset || isDatasetModel(model) ? [] : DIMENSIONS[model as CoreModel]).map(async (dimension) => {
        const [c, p] = await Promise.all([
          run(organisationId, windowed(config, from, now, dimension)).then(asMap),
          run(organisationId, windowed(config, previousFrom, from, dimension)).then(asMap),
        ]);
        const labels = new Set([...c.keys(), ...p.keys()]);
        const rows = [...labels].map((label) => {
          const cv = c.get(label) ?? 0;
          const pv = p.get(label) ?? 0;
          return { label, change: round2(cv - pv), values: { current: cv, previous: pv } };
        });
        return { dimension, label: METRIC_FIELDS[dimension].label, rows };
      }),
    );
    const byMonth = await Promise.all(
      months.map(async (m) => {
        const result = await executeMetric(organisationId, windowed(config, m.start, m.end));
        if (result.error) throw new Error(result.error);
        // A month with too few people is left out: 0 would be wrong.
        return result.tooFew ? [] : [{ month: m.label, value: result.value ?? 0 }];
      }),
    );
    monthValues = byMonth.flat();
    const top = breakdowns.find((b) => b.rows.some((r) => r.change !== 0)) ?? breakdowns[0];
    const { dateFrom: _f, dateTo: _t, ...rest } = config;
    pinWidget = {
      widgetType: 'custom-card',
      config: {
        title: `${name}${top ? ` by ${top.label.toLowerCase()}` : ''}`,
        metricConfig: {
          ...rest,
          dateWindow: PERIOD_WINDOWS[days],
          comparison: { type: 'previous_period' },
          ...(top ? { groupBy: top.dimension } : {}),
        },
      },
    };
  }

  for (const b of breakdowns) {
    b.rows = b.rows.filter((r) => r.change !== 0).sort((a, z) => Math.abs(z.change) - Math.abs(a.change)).slice(0, 5);
  }
  const topContributors = breakdowns
    .flatMap((b) => b.rows.map((r) => ({ dimension: b.label, label: r.label, change: r.change })))
    .sort((a, z) => Math.abs(z.change) - Math.abs(a.change))
    .slice(0, 3);

  const change = round2(current - previous);
  return {
    metric: name,
    period: { days, from: day(from), to: day(now), previousFrom: day(previousFrom) },
    current,
    previous,
    change,
    changePercent: previous === 0 ? null : round2((change / previous) * 100),
    breakdowns,
    topContributors,
    months: monthValues,
    pinWidget,
  };
}

// ── audit_dashboard ──────────────────────────────────────────────────────────

export type AuditKind = 'duplicate' | 'chart_type' | 'missing_comparison' | 'empty' | 'broken';

export interface AuditFix {
  tool: 'add_widget' | 'update_widget' | 'remove_widget';
  args: Record<string, unknown>;
}

export interface AuditIssue {
  kind: AuditKind;
  widgetIds: string[];
  message: string;
  fixes: AuditFix[];
}

export interface AuditFacts {
  /** Rows per dataset in the organisation. */
  datasetRows: Record<CoreModel, number>;
  /** Result for each custom card, by widget id. */
  customResults: Record<string, MetricResult>;
}

/** The dataset behind each built-in widget, used to spot widgets with nothing to show. */
const WIDGET_DATASET: Record<string, CoreModel> = {
  'kpi-headcount': 'employee',
  'kpi-hires': 'employee',
  'kpi-attrition': 'employee',
  'kpi-time-to-fill': 'pipelineRole',
  'kpi-offer-acceptance': 'offer',
  'chart-headcount-trend': 'employee',
  'chart-department-breakdown': 'employee',
  'chart-location-breakdown': 'employee',
  'chart-workforce-mix': 'employee',
  'chart-pipeline-funnel': 'application',
  'chart-hires-vs-attrition': 'employee',
  'chart-headcount-bridge': 'employee',
  'chart-hires-attrition-rate': 'employee',
  'chart-retention-cohorts': 'employee',
  'table-recent-hires': 'employee',
  'table-open-roles': 'pipelineRole',
};

/** Breakdowns in a custom card that a built-in chart draws better. */
const BETTER_CHART: Record<string, { widgetType: string; config: WidgetConfig }> = {
  'employee.department': { widgetType: 'chart-department-breakdown', config: {} },
  'employee.location': { widgetType: 'chart-location-breakdown', config: {} },
  'employee.level': { widgetType: 'chart-workforce-mix', config: { breakdownBy: 'level' } },
  'employee.employmentType': { widgetType: 'chart-workforce-mix', config: { breakdownBy: 'employmentType' } },
  'application.stage': { widgetType: 'chart-pipeline-funnel', config: {} },
};

const DATASET_NAMES: Record<CoreModel, string> = {
  employee: 'employee',
  pipelineRole: 'open role',
  application: 'application',
  offer: 'offer',
};

/** A custom card's metric, whether stored inline or as a preset key. */
export function cardMetric(widget: Pick<WidgetInstance, 'widgetType' | 'config'>): MetricConfig | null {
  if (widget.widgetType !== 'custom-card') return null;
  const raw = widget.config.metricConfig ?? CUSTOM_CARD_PRESETS[widget.config.metricKey ?? 'active-headcount']?.config;
  const parsed = metricConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function stableKey(widget: WidgetInstance): string {
  const config = { ...widget.config } as Record<string, unknown>;
  if (config.dateRange === 'dashboard') delete config.dateRange;
  if (widget.widgetType === 'custom-card') {
    delete config.title;
    if (!config.metricConfig) config.metricKey ??= 'active-headcount';
  }
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sort(x)]))
        : v;
  return `${widget.widgetType}:${JSON.stringify(sort(config))}`;
}

/** Checks a layout for problems. Pure: the facts are gathered by gatherAuditFacts. */
export function auditLayout(layout: LayoutConfig, facts: AuditFacts): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const widgets = layout.widgets;

  // Duplicates: same type and same options. Keep the first, remove the rest.
  const seen = new Map<string, WidgetInstance>();
  const duplicateIds = new Set<string>();
  for (const w of widgets) {
    const key = stableKey(w);
    const first = seen.get(key);
    if (!first) {
      seen.set(key, w);
      continue;
    }
    duplicateIds.add(w.id);
    issues.push({
      kind: 'duplicate',
      widgetIds: [first.id, w.id],
      message: `"${widgetLabel(w)}" appears twice with the same settings.`,
      fixes: [{ tool: 'remove_widget', args: { widgetId: w.id } }],
    });
  }

  const present = new Set(widgets.map(stableKey));

  for (const w of widgets) {
    if (duplicateIds.has(w.id)) continue;
    const label = widgetLabel(w);

    if (w.widgetType === 'custom-card') {
      const metric = cardMetric(w);
      const result = facts.customResults[w.id];
      if (!metric || result?.error) {
        issues.push({
          kind: 'broken',
          widgetIds: [w.id],
          message: `"${label}" cannot be calculated${result?.error ? `: ${result.error}` : '.'}`,
          fixes: [{ tool: 'remove_widget', args: { widgetId: w.id } }],
        });
        continue;
      }

      // Too few people to show is not the same as no data: with more people the card fills in by itself.
      const empty = result && !result.tooFew && (result.value === null || result.value === 0) && !(result.breakdown ?? []).some((b) => b.value !== 0);
      if (empty) {
        issues.push({
          kind: 'empty',
          widgetIds: [w.id],
          message: `"${label}" has no data for its filters and period.`,
          fixes: [{ tool: 'remove_widget', args: { widgetId: w.id } }],
        });
        continue;
      }

      const onlyActive = metric.filters.every((f) => f.field === 'employee.status' && f.operator === 'equals' && f.value === 'ACTIVE');
      const better = metric.groupBy && metric.aggregation === 'count' && onlyActive ? BETTER_CHART[metric.groupBy] : undefined;
      // Someone who chose a chart for this card has already dealt with its size, and built-in charts take no target.
      if (better && !metric.splitBy && !compactVisual(w.config.visual) && !w.config.target && modelOfFieldKey(metric.field) === modelOfFieldKey(metric.groupBy!) && !metric.dateField) {
        const alreadyThere = present.has(stableKey({ id: '', widgetType: better.widgetType, x: 0, y: 0, w: 0, h: 0, config: better.config }));
        issues.push({
          kind: 'chart_type',
          widgetIds: [w.id],
          message: `"${label}" lists a breakdown in a small card, which shows only six groups. ${WIDGET_REGISTRY[better.widgetType].name} draws it as a chart${alreadyThere ? ' and is already on the dashboard' : ''}.`,
          fixes: [
            ...(alreadyThere ? [] : [{ tool: 'add_widget' as const, args: { widgetType: better.widgetType, config: better.config } }]),
            { tool: 'remove_widget', args: { widgetId: w.id } },
          ],
        });
        continue;
      }

      const windowed = metric.dateField && metric.dateWindow && metric.dateWindow !== 'all_time';
      if (windowed && !metric.comparison) {
        issues.push({
          kind: 'missing_comparison',
          widgetIds: [w.id],
          message: `"${label}" covers a period but is not compared with the one before, so there is no way to tell if it is up or down.`,
          fixes: [
            {
              tool: 'update_widget',
              args: { widgetId: w.id, config: { title: label, metricConfig: { ...metric, comparison: { type: 'previous_period' } } } },
            },
          ],
        });
      }
      continue;
    }

    const dataset = WIDGET_DATASET[w.widgetType];
    if (dataset && facts.datasetRows[dataset] === 0) {
      issues.push({
        kind: 'empty',
        widgetIds: [w.id],
        message: `"${label}" is empty: there is no ${DATASET_NAMES[dataset]} data yet. Connect or import it, or remove the widget.`,
        fixes: [{ tool: 'remove_widget', args: { widgetId: w.id } }],
      });
    }
  }

  return issues;
}

export async function gatherAuditFacts(organisationId: string, layout: LayoutConfig): Promise<AuditFacts> {
  const [employee, pipelineRole, application, offer] = await Promise.all([
    prisma.employee.count({ where: { organisationId } }),
    prisma.pipelineRole.count({ where: { organisationId } }),
    prisma.application.count({ where: { pipelineRole: { organisationId } } }),
    prisma.offer.count({ where: { organisationId } }),
  ]);
  const cards = layout.widgets.filter((w) => w.widgetType === 'custom-card');
  const results = await Promise.all(
    cards.map(async (w) => [w.id, await executeMetric(organisationId, cardMetric(w) ?? w.config.metricConfig ?? {})] as const),
  );
  return { datasetRows: { employee, pipelineRole, application, offer }, customResults: Object.fromEntries(results) };
}

// ── Tools ────────────────────────────────────────────────────────────────────

/** Built here and added in buildTools; defineTool is passed in to avoid an import cycle. */
export function explainTools(
  ctx: AgentContext,
  defineTool: <S extends z.ZodTypeAny>(name: string, description: string, schema: S, handler: (args: z.infer<S>) => Promise<unknown>) => LoopTool,
): LoopTool[] {
  return [
    defineTool(
      'explain_change',
      'Explains why a number changed: compares the last N days with the N days before, breaks the change down by department, location (or source and stage for recruiting) and month, and names the biggest contributors. Returns pinWidget, a widget showing the change, to add only if the person wants it pinned.',
      explainInputSchema,
      async (input) => explainChange(ctx, input),
    ),
    defineTool(
      'audit_dashboard',
      'Checks the dashboard for duplicate widgets, breakdowns better shown as a chart, periods without a prior-period comparison, and empty or broken widgets. Each issue lists the tool calls that fix it; make the ones that help.',
      z.object({}),
      async () => {
        const issues = auditLayout(ctx.layout, await gatherAuditFacts(ctx.organisationId, ctx.layout));
        return { widgetCount: ctx.layout.widgets.length, issues };
      },
    ),
  ];
}
