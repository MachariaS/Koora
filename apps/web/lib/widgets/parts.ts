// Clicking part of a chart filters the dashboard by it. These pure helpers say
// which filter a chart's parts stand for, and keep every part on screen while
// one is selected.

import type { MetricResult } from '@koora/analytics';
import { resolveVisual } from '@koora/agent/visual';
import type { WidgetConfig } from './registry';

/** The filter a widget's parts set, or null when its parts cannot be one (periods, KPIs, tables). */
export function partFilterKey(widgetType: string, config: WidgetConfig, data: unknown): string | null {
  switch (widgetType) {
    case 'chart-department-breakdown':
      return 'department';
    case 'chart-location-breakdown':
      return 'employee.location';
    case 'chart-workforce-mix':
      return config.breakdownBy === 'level' ? 'employee.level' : 'employee.employmentType';
    case 'chart-pipeline-funnel':
      return 'application.stage';
    case 'custom-card':
      return (data as MetricResult | null)?.filterKey ?? null;
    default:
      return null;
  }
}

/** The filter a card's second breakdown sets, when it has one. */
export function seriesFilterKey(widgetType: string, data: unknown): string | null {
  return widgetType === 'custom-card' ? ((data as MetricResult | null)?.split?.filterKey ?? null) : null;
}

/** Built-in bar charts draw this many groups, largest first. */
export const MAX_CHART_GROUPS = 10;

/** The parts the widget draws from this data. */
function partsDrawn(widgetType: string, config: WidgetConfig, data: unknown): string[] {
  if (widgetType === 'custom-card') return resolveVisual(config.visual, data as MetricResult, { target: config.target !== undefined }).points.map((p) => p.label);
  if (!Array.isArray(data)) return [];
  const points = data as Array<{ label?: string; department?: string; stage?: string; count: number }>;
  const sorted = [...points].sort((a, b) => b.count - a.count);
  const drawn = widgetType.endsWith('-breakdown') ? sorted.slice(0, MAX_CHART_GROUPS) : sorted;
  return drawn.map((p) => p.label ?? p.department ?? p.stage ?? '');
}

/**
 * The data a chart draws while its own breakdown is filtered: every part from
 * `all` (the same query without that filter), so the others can still be
 * clicked (likewise for a second breakdown), with a custom card's number still the filtered one. Keeps
 * `filtered` when no selected part would be on screen.
 */
export function withAllParts(widgetType: string, config: WidgetConfig, filtered: unknown, all: unknown, selected: string[], selectedSeries: string[] = []): unknown {
  if (all && widgetType === 'custom-card') {
    const visual = resolveVisual(config.visual, all as MetricResult, { target: config.target !== undefined });
    // A filtered table shows the filtered rows and columns: its totals must match them.
    if (visual.chart === 'pivot' || visual.chart === 'heatmap') return filtered;
    if (selectedSeries.length && !visual.split?.series.some((s) => selectedSeries.includes(s.label))) return filtered;
  }
  const visible = all ? partsDrawn(widgetType, config, all) : [];
  if (!all || (!selected.length && !selectedSeries.length)) return filtered;
  if (selected.length && !selected.some((s) => visible.includes(s))) return filtered;
  if (widgetType !== 'custom-card') return all;
  const { breakdown, additive, split } = all as MetricResult;
  return { ...(filtered as MetricResult), breakdown, additive, ...(split ? { split } : {}) };
}
