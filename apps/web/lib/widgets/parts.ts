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

/** Built-in bar charts draw this many groups, largest first. */
export const MAX_CHART_GROUPS = 10;

/** The parts the widget draws from this data. */
function partsDrawn(widgetType: string, config: WidgetConfig, data: unknown): string[] {
  if (widgetType === 'custom-card') return resolveVisual(config.visual, data as MetricResult).points.map((p) => p.label);
  if (!Array.isArray(data)) return [];
  const points = data as Array<{ label?: string; department?: string; stage?: string; count: number }>;
  const sorted = [...points].sort((a, b) => b.count - a.count);
  const drawn = widgetType.endsWith('-breakdown') ? sorted.slice(0, MAX_CHART_GROUPS) : sorted;
  return drawn.map((p) => p.label ?? p.department ?? p.stage ?? '');
}

/**
 * The data a chart draws while its own breakdown is filtered: every part from
 * `all` (the same query without that filter), so the others can still be
 * clicked, with a custom card's number still the filtered one. Keeps
 * `filtered` when no selected part would be on screen.
 */
export function withAllParts(widgetType: string, config: WidgetConfig, filtered: unknown, all: unknown, selected: string[]): unknown {
  const visible = all ? partsDrawn(widgetType, config, all) : [];
  if (!selected.some((s) => visible.includes(s))) return filtered;
  return widgetType === 'custom-card'
    ? { ...(filtered as MetricResult), breakdown: (all as MetricResult).breakdown, additive: (all as MetricResult).additive }
    : all;
}
