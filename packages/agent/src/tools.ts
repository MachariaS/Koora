// The agent's tools (F2.1). Each one is a thin wrapper over code Koora already
// validates: the metric engine, the widget registry and Prisma queries scoped
// to one organisation. Tools never see or return people: datasets are counted,
// metrics are aggregates, and breakdowns are by department, location and the
// like. Every argument is parsed with Zod before anything runs.

import { z } from 'zod';
import { prisma } from '@koora/db';
import {
  describeMetricConfig,
  getMetricFields,
  restrictedFieldsUsed,
  CUSTOM_CARD_PRESETS,
  executeMetric,
  metricConfigSchema,
  metricFilterSchema,
  whyHidden,
  type MetricConfig,
  type MetricFieldRegistry,
  type MetricResult,
} from '@koora/analytics';
import type { LoopTool } from '@platform/ai';
import { outlined, toJsonSchema } from './jsonSchema';
import { applyMetricChanges, metricChangesSchema } from './metricChanges';
import { chartUnavailableFor, compactVisual, isSpread, usesSplit, visualSpecSchema } from './visual';
import { takesTarget, targetSchema } from './target';
import { WIDGET_REGISTRY, type LayoutConfig, type WidgetConfig, type WidgetInstance } from './widgets';
import { defaultSize, findSlot, reflow, widgetLabel, type ChangeItem, GRID_COLUMNS } from './layout';
import { explainTools } from './explain';
import { cardMetric, countFieldOf, suggestTools } from './suggestMetrics';

// The deep argument shapes go to the model as one-line outlines (K4).
for (const schema of [metricConfigSchema, metricChangesSchema, visualSpecSchema, targetSchema]) outlined(schema);
outlined(metricFilterSchema, 'Filter');

// ── Context ──────────────────────────────────────────────────────────────────

export interface ApprovedMetric {
  key: string;
  name: string;
  description: string;
  config: MetricConfig;
}

/** The state one agent run works on. Tools change `layout` and `proposals`; nothing is saved here. */
export interface AgentContext {
  organisationId: string;
  layout: LayoutConfig;
  /** Set when the agent starts a new dashboard instead of editing the current one. */
  newDashboardName?: string;
  /** Things that leave the canvas: metrics for the registry, emailed reports. */
  proposals: ChangeItem[];
  /** Metrics the organisation has approved (F2.5); loaded once per run. */
  orgMetrics: ApprovedMetric[];
  /** Emails of the organisation's Koora users: the only allowed report recipients. */
  memberEmails: string[];
  /** Makes unique ids for widgets and proposals. */
  nextId: (prefix: string) => string;
  /** Extra tools registered by later features (explain, audit). */
  extraTools?: LoopTool[];
  /** Set when the run starts from changes the person has not applied yet: puts the saved dashboard back. */
  discardPending?: () => void;
}

export function defineTool<S extends z.ZodTypeAny>(
  name: string,
  description: string,
  schema: S,
  handler: (args: z.infer<S>) => Promise<unknown>,
): LoopTool {
  return {
    name,
    description,
    parameters: toJsonSchema(schema),
    async execute(raw) {
      const parsed = schema.safeParse(raw ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(`Invalid arguments${issue?.path.length ? ` at ${issue.path.join('.')}` : ''}: ${issue?.message ?? 'unknown'}`);
      }
      return handler(parsed.data);
    },
  };
}

// ── Widget config validation ─────────────────────────────────────────────────

export const widgetConfigInputSchema = z.object({
  title: z.string().trim().min(1).max(80).optional().describe('Display title (custom cards)'),
  dateRange: z
    .enum(['dashboard', '30d', '90d', '12m'])
    .optional()
    .describe('Fixed date range for widgets that support one; "dashboard" follows the dashboard filter'),
  breakdownBy: z.enum(['employmentType', 'level']).optional().describe('chart-workforce-mix only'),
  limit: z.number().int().min(1).max(50).optional().describe('table-recent-hires only: rows to show'),
  metricKey: z.string().optional().describe('custom-card: a preset or approved metric key from list_metrics'),
  metricConfig: metricConfigSchema.optional().describe('custom-card: a full metric definition (see describe_fields)'),
  metricChanges: metricChangesSchema
    .optional()
    .describe('update_widget on a custom-card: changes only these parts of its metric and keeps the rest. Use this for edits, not metricConfig'),
  ignoreFilters: z
    .boolean()
    .optional()
    .describe("custom-card: true keeps the card's own period and filters; otherwise the dashboard's dates and departments apply"),
  visual: visualSpecSchema
    .optional()
    .describe('custom-card: how the card looks. Settings you leave out keep their current value; the numbers never change'),
  target: targetSchema
    .nullable()
    .optional()
    .describe('kpi-* and custom-card: the number to reach, shown as on or off target. With a breakdown it is for each group and drawn as a line. null removes it. Use this, not metricConfig.comparison, for targets'),
});
export type WidgetConfigInput = z.infer<typeof widgetConfigInputSchema>;

/**
 * Turns tool input into a WidgetConfig the canvas can render. Options the
 * widget type does not support are dropped and reported back, so the model
 * learns without the whole call failing.
 */
export async function buildWidgetConfig(
  ctx: AgentContext,
  widgetType: string,
  input: WidgetConfigInput,
): Promise<{ config: WidgetConfig; ignored: string[]; shows?: CardNumbers }> {
  const def = WIDGET_REGISTRY[widgetType];
  if (!def) throw new Error(`Unknown widget type "${widgetType}". Call list_metrics for valid types.`);

  const config: WidgetConfig = {};
  const ignored: string[] = [];
  let shows: CardNumbers | undefined;

  if (input.dateRange) {
    if (def.configSchema.dateRange) config.dateRange = input.dateRange;
    else ignored.push('dateRange');
  }
  if (input.breakdownBy) {
    if (widgetType === 'chart-workforce-mix') config.breakdownBy = input.breakdownBy;
    else ignored.push('breakdownBy');
  }
  if (input.limit !== undefined) {
    if (widgetType === 'table-recent-hires') config.limit = input.limit;
    else ignored.push('limit');
  }

  if (input.target) {
    if (takesTarget(widgetType)) config.target = input.target;
    else ignored.push('target');
  }

  if (widgetType === 'custom-card') {
    if (input.ignoreFilters !== undefined) config.ignoreFilters = input.ignoreFilters;
    const visual = compactVisual(input.visual);
    if (visual) config.visual = visual;
    if (input.metricConfig) {
      const check = await executeMetric(ctx.organisationId, input.metricConfig);
      if (check.error) throw new Error(`Metric is not valid: ${check.error}`);
      const chart = config.visual?.chart;
      const problem = chart && chartUnavailableFor(chart, check, { target: Boolean(config.target) });
      if (problem) ignored.push(`visual.chart ${chart} (${problem}; the recommended chart is drawn)`);
      else if (chart && chart !== 'auto' && chart !== 'number' && !isSpread(chart) && check.split && !usesSplit(chart, { columns: check.split.kind ?? 'group' })) {
        ignored.push(`splitBy (${chart} shows only the first breakdown; use stacked, grouped or pivot)`);
      }
      config.metricConfig = metricConfigSchema.parse(input.metricConfig);
      config.title = input.title ?? 'Custom metric';
      shows = cardNumbers(config, check);
    } else if (input.metricKey) {
      const orgMetric = ctx.orgMetrics.find((m) => m.key === input.metricKey);
      if (orgMetric) {
        config.metricConfig = orgMetric.config;
        config.title = input.title ?? orgMetric.name;
      } else if (CUSTOM_CARD_PRESETS[input.metricKey]) {
        config.metricKey = input.metricKey;
        if (input.title) config.title = input.title;
      } else {
        throw new Error(`Unknown metricKey "${input.metricKey}". Call list_metrics, or pass metricConfig.`);
      }
    } else {
      throw new Error('A custom-card needs metricKey or metricConfig.');
    }
  } else {
    if (input.metricKey) ignored.push('metricKey');
    if (input.metricConfig) ignored.push('metricConfig');
    if (input.ignoreFilters) ignored.push('ignoreFilters');
    if (input.visual) ignored.push('visual');
    if (input.title) config.title = input.title;
  }

  return { config, ignored, ...(shows ? { shows } : {}) };
}

/** What a custom card now shows, so the agent notices a filter that matches nothing. */
interface CardNumbers {
  value: string;
  groups?: number;
  secondGroups?: number;
  warnings?: string[];
}

function cardNumbers(config: WidgetConfig, result: MetricResult): CardNumbers {
  const metric = config.metricConfig!;
  const warnings: string[] = [];
  const filtered = metric.filters.length > 0 || Boolean(metric.denominator?.filters.length);
  const hidden = whyHidden(result);
  if (hidden) warnings.push(hidden);
  else if (filtered && !result.value && !result.breakdown?.some((b) => b.value)) {
    warnings.push('No records match. Check the spelling and capitals of each filter value with find_values, or the period.');
  }
  if (!config.ignoreFilters && metric.dateField && metric.dateWindow && metric.dateWindow !== 'all_time') {
    warnings.push("The dashboard's dates replace this period. Set ignoreFilters true if the person asked for this period.");
  }
  return {
    value: result.formattedValue,
    ...(result.breakdown ? { groups: result.breakdown.length } : {}),
    ...(result.split ? { secondGroups: result.split.columns.length } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

// ── Values of a field ────────────────────────────────────────────────────────

const MAX_VALUES = 40;

function summariseWidget(w: WidgetInstance) {
  return {
    id: w.id,
    widgetType: w.widgetType,
    title: widgetLabel(w),
    position: { x: w.x, y: w.y, w: w.w, h: w.h },
    config: w.config,
  };
}

function findWidget(ctx: AgentContext, widgetId: string): WidgetInstance {
  const widget = ctx.layout.widgets.find((w) => w.id === widgetId);
  if (!widget) throw new Error(`No widget with id "${widgetId}". Call get_dashboard for ids.`);
  return widget;
}

const sizeSchema = {
  w: z.number().int().min(1).max(GRID_COLUMNS).optional().describe('Width in grid columns (12 across)'),
  h: z.number().int().min(1).max(12).optional().describe('Height in rows'),
};

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

// ── Tools ────────────────────────────────────────────────────────────────────

export function buildTools(ctx: AgentContext): LoopTool[] {
  const { organisationId } = ctx;

  const tools: LoopTool[] = [
    defineTool(
      'list_datasets',
      'Lists the data sources connected to Koora and how many records each dataset holds. Returns counts only.',
      z.object({}),
      async () => {
        const [sources, employees, roles, applications, offers] = await Promise.all([
          prisma.dataSource.findMany({
            where: { organisationId },
            select: { name: true, kind: true, status: true, lastSyncedAt: true },
            orderBy: { createdAt: 'asc' },
          }),
          prisma.employee.count({ where: { organisationId } }),
          prisma.pipelineRole.count({ where: { organisationId } }),
          prisma.application.count({ where: { pipelineRole: { organisationId } } }),
          prisma.offer.count({ where: { organisationId } }),
        ]);
        return {
          sources: sources.map((s) => ({ ...s, lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null })),
          datasets: [
            { model: 'employee', records: employees },
            { model: 'pipelineRole', records: roles },
            { model: 'application', records: applications },
            { model: 'offer', records: offers },
          ],
        };
      },
    ),

    defineTool(
      'describe_fields',
      'Describes the fields a custom metric can measure, filter, group and date by. Use before building a metricConfig. A field with sharedDimension can be broken down with metricConfig.dimension, which also joins a ratio across two datasets. splitBy adds a second breakdown by another groupable field of the same dataset (needs groupBy or dimension). A field of type date can be used in groupBy or splitBy, not both, when dateLevel is day, week, month, quarter or year.',
      z.object({
        model: z
          .string()
          .max(60)
          .optional()
          .describe('Limit to one dataset: employee, pipelineRole, application, offer, or a custom dataset key such as ds_clinic_visits'),
      }),
      // Includes the organisation's custom fields (F3.1): their names, never their values.
      async ({ model }) =>
        Object.entries(await getMetricFields(ctx.organisationId))
          .filter(([, f]) => (!model || f.model === model) && !f.restricted)
          .map(([key, f]) => ({
            key,
            label: f.label,
            model: f.model,
            ...(f.modelLabel ? { dataset: f.modelLabel } : {}),
            type: f.type,
            ...(f.grain ? { timeColumn: true, grain: f.grain } : {}),
            aggregations: f.aggregations,
            groupable: f.groupable,
            ...(f.dimension ? { sharedDimension: f.dimension } : {}),
            filterable: f.filterable,
            ...(f.latest ? { use: 'Filter by Yes for the latest only; without it every past record counts too.' } : {}),
            ...(f.related ? { fromLinkedDataset: f.related.dataset } : f.calc ? { calculated: true, ...(f.enumValues ? { values: f.enumValues } : {}) } : f.attribute ? { custom: true } : f.enumValues ? { values: f.enumValues } : {}),
          })),
    ),

    defineTool(
      'list_metrics',
      'Lists widget types that can be added to a dashboard, the preset metrics for custom cards, and metrics the organisation has approved.',
      z.object({}),
      async () => {
        const fields = await getMetricFields(ctx.organisationId);
        const formula = (config: MetricConfig): string | undefined => {
          try {
            return describeMetricConfig(config, fields).formula;
          } catch {
            return undefined;
          }
        };
        return {
          widgetTypes: Object.values(WIDGET_REGISTRY).map((d) => ({
            widgetType: d.id,
            name: d.name,
            description: d.description,
            category: d.category,
            supportsDateRange: Boolean(d.configSchema.dateRange),
            defaultSize: d.defaultSize,
          })),
          // Presets that read a restricted field (F3.6) are left out: the agent cannot run them.
          presetMetrics: Object.entries(CUSTOM_CARD_PRESETS)
            .filter(([, p]) => !restrictedFieldsUsed(p.config, fields).length)
            .map(([key, p]) => ({ metricKey: key, name: p.label, formula: formula(p.config) })),
          approvedMetrics: ctx.orgMetrics.map((m) => ({ metricKey: m.key, name: m.name, description: m.description, formula: formula(m.config) })),
        };
      },
    ),

    defineTool(
      'run_metric',
      'Computes a metric and returns its value, optional breakdown and comparison. Pass a metricKey from list_metrics, or a full metricConfig. filters, groupBy and dateWindow override the base metric.',
      z.object({
        metricKey: z.string().optional(),
        metricConfig: metricConfigSchema.optional(),
        filters: z.array(metricFilterSchema).optional(),
        groupBy: z.string().optional().describe('A groupable field key, e.g. employee.department'),
        dateField: z.string().optional(),
        dateWindow: z.enum(['last_7', 'last_30', 'last_90', 'last_365', 'this_year', 'all_time']).optional(),
      }),
      async (args) => {
        let base: MetricConfig | undefined = args.metricConfig;
        if (!base && args.metricKey) {
          base = ctx.orgMetrics.find((m) => m.key === args.metricKey)?.config ?? CUSTOM_CARD_PRESETS[args.metricKey]?.config;
          if (!base) throw new Error(`Unknown metricKey "${args.metricKey}".`);
        }
        if (!base) throw new Error('Pass metricKey or metricConfig.');
        const config: MetricConfig = {
          ...base,
          ...(args.filters ? { filters: [...base.filters, ...args.filters] } : {}),
          ...(args.groupBy ? { groupBy: args.groupBy, dimension: undefined, splitBy: undefined, dateLevel: undefined } : {}),
          ...(args.dateField ? { dateField: args.dateField } : {}),
          ...(args.dateWindow ? { dateWindow: args.dateWindow } : {}),
        };
        const result = await executeMetric(organisationId, config);
        if (result.error) throw new Error(result.error);
        return {
          value: result.noData ? null : result.value,
          formattedValue: result.formattedValue,
          ...(result.breakdown ? { breakdown: result.breakdown.slice(0, 12) } : {}),
          ...(result.split ? { secondBreakdown: result.split.cells.slice(0, 60), ...(result.split.cells.length > 60 ? { secondBreakdownCells: result.split.cells.length } : {}) } : {}),
          ...(result.comparison ? { comparison: result.comparison } : {}),
          // What the number covers and which groups are hidden (F5), so it is never given as 0 or as everyone.
          ...(result.filterNotes ? { notes: result.filterNotes.map((n) => n.detail) } : {}),
        };
      },
    ),

    defineTool(
      'find_values',
      'Lists the values a text or list field holds, with how many records have each. Call it before filtering by a value: equals and in match exact spelling and capitals. One idea is often several values, e.g. clinical staff may be Nurse, Doctor and Clinical Officer.',
      z.object({
        field: z.string().describe('A groupable, filterable field key from describe_fields'),
        search: z.string().trim().max(60).optional().describe('Only values containing this text'),
      }),
      async ({ field: key, search }) => {
        const fields = await getMetricFields(organisationId);
        const field = fields[key];
        if (!field) throw new Error(`Unknown field: ${key}. Call describe_fields.`);
        if (field.restricted) throw new Error(`${key} is restricted.`);
        if (!field.groupable || !field.filterable || field.type === 'date' || field.type === 'number') {
          throw new Error(`${key} is not a text or list field with values to list.`);
        }
        const count = countFieldOf(field.model, fields);
        // Structure, not people: no employee numbers.
        if (!count || field.dimension === 'employee') throw new Error(`The values of ${key} cannot be listed.`);
        const result = await executeMetric(organisationId, metricConfigSchema.parse({ field: count, aggregation: 'count', groupBy: key }));
        if (result.error) throw new Error(result.error);
        const all = result.breakdown ?? [];
        const records = all.reduce((sum, b) => sum + b.value, 0);
        if (all.length > 12 && all.length > records / 2) {
          throw new Error(`${key} is different for nearly every record, so it looks like a name or a number, not a category. Its values are not listed.`);
        }
        const wanted = search?.toLowerCase();
        const found = wanted ? all.filter((b) => b.label.toLowerCase().includes(wanted)) : all;
        return {
          values: found.slice(0, MAX_VALUES).map((b) => ({ value: b.label, records: b.value })),
          ...(found.length > MAX_VALUES ? { notShown: found.length - MAX_VALUES } : {}),
          ...(wanted && !found.length ? { otherValues: all.slice(0, MAX_VALUES).map((b) => b.label) } : {}),
        };
      },
    ),

    defineTool(
      'get_dashboard',
      'Shows the dashboard being edited: every widget with its id, type, title, position and config.',
      z.object({}),
      async () => ({
        name: ctx.newDashboardName ?? null,
        widgets: ctx.layout.widgets.map(summariseWidget),
      }),
    ),

    defineTool(
      'create_dashboard',
      'Starts a new, empty dashboard with this name. Later widget tools edit the new dashboard. Use only when asked for a new dashboard.',
      z.object({ name: z.string().trim().min(1).max(60) }),
      async ({ name }) => {
        ctx.newDashboardName = name;
        ctx.layout = { widgets: [] };
        return { ok: true, name };
      },
    ),

    defineTool(
      'add_widget',
      'Adds a widget to the dashboard. KPI cards go at the top, charts and tables below. Returns the new widget id.',
      z.object({
        widgetType: z.string().describe('A widgetType from list_metrics'),
        // metricChanges edits an existing card, so add_widget leaves it out (K4: a smaller definition).
        config: widgetConfigInputSchema.omit({ metricChanges: true }).optional(),
        ...sizeSchema,
      }),
      async ({ widgetType, config: input, w, h }) => {
        const { config, ignored, shows } = await buildWidgetConfig(ctx, widgetType, input ?? {});
        const size = defaultSize(widgetType);
        const width = w ?? size.w;
        const height = h ?? size.h;
        const slot = findSlot(ctx.layout.widgets, width, height);
        const widget: WidgetInstance = { id: ctx.nextId('w'), widgetType, ...slot, w: width, h: height, config };
        ctx.layout = { widgets: [...ctx.layout.widgets, widget] };
        return { widgetId: widget.id, title: widgetLabel(widget), ...(shows ? { shows } : {}), ...(ignored.length ? { ignoredOptions: ignored } : {}) };
      },
    ),

    defineTool(
      'update_widget',
      "Changes a widget's options or size. Options you pass replace the current ones; others are kept.",
      z.object({ widgetId: z.string(), config: widgetConfigInputSchema.optional(), ...sizeSchema }),
      async ({ widgetId, config: input, w, h }) => {
        const widget = findWidget(ctx, widgetId);
        let config = widget.config;
        let ignored: string[] = [];
        let shows: CardNumbers | undefined;
        let notes: string[] = [];
        if (input) {
          const { metricChanges, ...rest } = input;
          if (metricChanges) {
            if (widget.widgetType !== 'custom-card') {
              throw new Error(`${widgetLabel(widget)} is a built-in widget with a fixed metric. Add a custom-card that shows what was asked for instead.`);
            }
            if (rest.metricConfig) throw new Error('Pass metricChanges or metricConfig, not both.');
            // With a metricKey too, the changes apply to that metric.
            const orgMetric = ctx.orgMetrics.find((m) => m.key === rest.metricKey);
            const base = orgMetric
              ? { metric: orgMetric.config, title: orgMetric.name }
              : cardMetric(rest.metricKey ? { metricKey: rest.metricKey } : widget.config);
            if (!base) throw new Error('This card has no metric to change. Pass a full metricConfig.');
            const changed = applyMetricChanges(base.metric, metricChanges, await getMetricFields(organisationId));
            rest.metricConfig = changed.config;
            rest.title ??= base.title;
            delete rest.metricKey;
            notes = changed.notes;
          }
          const merged: WidgetConfigInput = {
            ...(widget.config as WidgetConfigInput),
            ...rest,
            ...(rest.metricConfig ? { metricKey: undefined } : {}),
            ...(rest.metricKey ? { metricConfig: undefined } : {}),
            ...(rest.visual ? { visual: { ...compactVisual(widget.config.visual), ...rest.visual } } : {}),
          };
          ({ config, ignored, shows } = await buildWidgetConfig(ctx, widget.widgetType, merged));
        }
        const updated: WidgetInstance = { ...widget, config, w: w ?? widget.w, h: h ?? widget.h };
        ctx.layout = { widgets: ctx.layout.widgets.map((x) => (x.id === widgetId ? updated : x)) };
        return {
          ok: true,
          title: widgetLabel(updated),
          ...(shows ? { shows } : {}),
          ...(notes.length ? { notes } : {}),
          ...(ignored.length ? { ignoredOptions: ignored } : {}),
        };
      },
    ),

    defineTool(
      'remove_widget',
      'Removes a widget from the dashboard. The person always reviews removals before they apply.',
      z.object({ widgetId: z.string() }),
      async ({ widgetId }) => {
        findWidget(ctx, widgetId);
        ctx.layout = { widgets: ctx.layout.widgets.filter((w) => w.id !== widgetId) };
        return { ok: true };
      },
    ),

    defineTool(
      'reorder_widgets',
      'Lays the dashboard out again in this order, left to right and top to bottom. Widgets not listed keep their order after the listed ones.',
      z.object({ widgetIds: z.array(z.string()).min(1) }),
      async ({ widgetIds }) => {
        for (const id of widgetIds) findWidget(ctx, id);
        const listed = widgetIds.map((id) => ctx.layout.widgets.find((w) => w.id === id)!);
        const rest = ctx.layout.widgets.filter((w) => !widgetIds.includes(w.id));
        ctx.layout = { widgets: reflow([...listed, ...rest]) };
        return { ok: true };
      },
    ),

    defineTool(
      'propose_metric',
      'Proposes a new metric for the organisation registry. It is checked by the query engine now and saved only after a person approves it. To show it, also add a custom-card with the same metricConfig.',
      z.object({
        name: z.string().trim().min(1).max(60),
        description: z.string().trim().min(1).max(300).describe('What it measures, in plain words'),
        metricConfig: metricConfigSchema,
      }),
      async ({ name, description, metricConfig }) => {
        const result = await executeMetric(organisationId, metricConfig);
        if (result.error) throw new Error(`Metric is not valid: ${result.error}`);
        const config = metricConfigSchema.parse(metricConfig);
        const fieldsUsed = metricFieldsUsed(config);
        // A second version of the same metric takes the first one's place.
        ctx.proposals = ctx.proposals.filter((p) => p.kind !== 'propose_metric' || p.metric.name !== name);
        ctx.proposals.push({
          id: ctx.nextId('metric'),
          kind: 'propose_metric',
          metric: { name, description, config, fieldsUsed, previewValue: result.formattedValue },
        });
        return { proposed: true, currentValue: result.formattedValue, fieldsUsed };
      },
    ),

    defineTool(
      'schedule_report',
      'Proposes a weekly email digest of the biggest changes. Recipients must be Koora users in this organisation. The person reviews it before anything is sent.',
      z.object({
        day: z.enum(DAYS).describe('Day of the week to send'),
        recipients: z.array(z.string().trim().toLowerCase()).min(1).max(20).describe('Email addresses of Koora users'),
      }),
      async ({ day, recipients }) => {
        const members = new Set(ctx.memberEmails.map((e) => e.toLowerCase()));
        const unknown = recipients.filter((r) => !members.has(r));
        if (unknown.length) {
          throw new Error(`${unknown.length} recipient(s) are not Koora users in this organisation. Invite them first.`);
        }
        // There is one digest schedule, so a new one replaces it.
        ctx.proposals = ctx.proposals.filter((p) => p.kind !== 'schedule_report');
        ctx.proposals.push({
          id: ctx.nextId('report'),
          kind: 'schedule_report',
          report: { dayOfWeek: DAYS.indexOf(day), recipients: [...new Set(recipients)] },
        });
        return { proposed: true };
      },
    ),
  ];

  const { discardPending } = ctx;
  if (discardPending) {
    tools.push(
      defineTool(
        'discard_pending_changes',
        'Drops every change the person has not applied yet and goes back to the saved dashboard. Use only when they want to start over or no longer want those changes.',
        z.object({}),
        async () => {
          discardPending();
          return { ok: true, widgets: ctx.layout.widgets.map(summariseWidget) };
        },
      ),
    );
  }

  return [...tools, ...explainTools(ctx, defineTool), ...suggestTools(ctx, defineTool), ...(ctx.extraTools ?? [])];
}

/** Every field key a metric reads: measured, filtered, grouped and dated. */
export function metricFieldsUsed(config: MetricConfig): string[] {
  const keys = [
    config.field,
    ...config.filters.map((f) => f.field),
    ...config.rateFilters.map((f) => f.field),
    config.groupBy,
    config.splitBy,
    config.compareWith,
    config.dateField,
    // The bottom of a ratio (F3.4).
    config.denominator?.field,
    ...(config.denominator?.filters.map((f) => f.field) ?? []),
    config.denominator?.dateField,
  ].filter((k): k is string => Boolean(k));
  return [...new Set(keys)];
}
