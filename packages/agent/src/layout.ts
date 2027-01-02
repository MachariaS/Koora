// Pure layout helpers shared by the agent tools, the change preview on the
// canvas and undo. Nothing here touches the database, so client components
// may import it as '@koora/agent/layout'.

import type { MetricConfig } from '@koora/analytics';
import { WIDGET_REGISTRY, type LayoutConfig, type WidgetInstance } from './widgets';

export const GRID_COLUMNS = 12;

// ── Change items ─────────────────────────────────────────────────────────────
// One reviewable unit of an agent change. Layout items describe a widget's
// state before and after; proposals are things that leave the canvas (a new
// metric in the registry, a report sent by email).

export type LayoutChangeItem =
  | { id: string; kind: 'add'; widget: WidgetInstance }
  | { id: string; kind: 'update'; before: WidgetInstance; after: WidgetInstance }
  | { id: string; kind: 'remove'; widget: WidgetInstance };

export interface MetricProposal {
  name: string;
  description: string;
  config: MetricConfig;
  fieldsUsed: string[];
  /** Formatted value when the agent validated it, for the preview. */
  previewValue?: string;
}

export interface ReportProposal {
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  recipients: string[];
}

export type ChangeItem =
  | LayoutChangeItem
  | { id: string; kind: 'propose_metric'; metric: MetricProposal }
  | { id: string; kind: 'schedule_report'; report: ReportProposal };

export type ChangeKind = ChangeItem['kind'];

/**
 * Items that always need a person to look at them first, whatever the
 * autonomy level: deleting widgets, adding to the metric registry and
 * anything sent outside Koora (F2.3).
 */
export function isSensitive(item: ChangeItem): boolean {
  return item.kind === 'remove' || item.kind === 'propose_metric' || item.kind === 'schedule_report';
}

export function isLayoutItem(item: ChangeItem): item is LayoutChangeItem {
  return item.kind === 'add' || item.kind === 'update' || item.kind === 'remove';
}

// ── Diff ─────────────────────────────────────────────────────────────────────

function sameWidget(a: WidgetInstance, b: WidgetInstance): boolean {
  return (
    a.widgetType === b.widgetType &&
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h &&
    stableStringify(a.config) === stableStringify(b.config)
  );
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** Widgets added, changed and removed going from `before` to `after`. */
export function diffLayouts(before: LayoutConfig, after: LayoutConfig): LayoutChangeItem[] {
  const beforeById = new Map(before.widgets.map((w) => [w.id, w]));
  const afterById = new Map(after.widgets.map((w) => [w.id, w]));
  const items: LayoutChangeItem[] = [];

  for (const w of after.widgets) {
    const prev = beforeById.get(w.id);
    if (!prev) items.push({ id: `add:${w.id}`, kind: 'add', widget: w });
    else if (!sameWidget(prev, w)) items.push({ id: `update:${w.id}`, kind: 'update', before: prev, after: w });
  }
  for (const w of before.widgets) {
    if (!afterById.has(w.id)) items.push({ id: `remove:${w.id}`, kind: 'remove', widget: w });
  }
  return items;
}

// ── Apply / invert ───────────────────────────────────────────────────────────

/**
 * Applies layout items to `layout`. Items that no longer fit (an update or
 * remove for a widget that is gone, an add for one already present) are
 * skipped, so a change can be applied or undone after other edits.
 */
export function applyLayoutItems(layout: LayoutConfig, items: ChangeItem[]): LayoutConfig {
  let widgets = [...layout.widgets];
  for (const item of items) {
    switch (item.kind) {
      case 'add':
        if (!widgets.some((w) => w.id === item.widget.id)) {
          widgets.push({ ...item.widget, y: Math.max(item.widget.y, 0) });
        }
        break;
      case 'update':
        widgets = widgets.map((w) => (w.id === item.after.id ? item.after : w));
        break;
      case 'remove':
        widgets = widgets.filter((w) => w.id !== item.widget.id);
        break;
      default:
        break;
    }
  }
  return { widgets };
}

/** The items that undo `items`. */
export function invertLayoutItems(items: ChangeItem[]): LayoutChangeItem[] {
  const inverted: LayoutChangeItem[] = [];
  for (const item of [...items].reverse()) {
    if (item.kind === 'add') inverted.push({ id: `remove:${item.widget.id}`, kind: 'remove', widget: item.widget });
    else if (item.kind === 'remove') inverted.push({ id: `add:${item.widget.id}`, kind: 'add', widget: item.widget });
    else if (item.kind === 'update') {
      inverted.push({ id: `update:${item.before.id}`, kind: 'update', before: item.after, after: item.before });
    }
  }
  return inverted;
}

// ── Placement ────────────────────────────────────────────────────────────────

function overlaps(a: { x: number; y: number; w: number; h: number }, b: WidgetInstance): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** First free slot, scanning rows top to bottom, for a widget of size w×h. */
export function findSlot(widgets: WidgetInstance[], w: number, h: number): { x: number; y: number } {
  const width = Math.min(Math.max(w, 1), GRID_COLUMNS);
  const bottom = widgets.reduce((m, wd) => Math.max(m, wd.y + wd.h), 0);
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x + width <= GRID_COLUMNS; x++) {
      const box = { x, y, w: width, h };
      if (!widgets.some((wd) => overlaps(box, wd))) return { x, y };
    }
  }
  return { x: 0, y: bottom };
}

/** Lays widgets out in the given order, packing them left to right, top to bottom. */
export function reflow(widgets: WidgetInstance[]): WidgetInstance[] {
  const placed: WidgetInstance[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const w of widgets) {
    const width = Math.min(w.w, GRID_COLUMNS);
    if (x + width > GRID_COLUMNS) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    placed.push({ ...w, x, y, w: width });
    x += width;
    rowHeight = Math.max(rowHeight, w.h);
  }
  return placed;
}

/** Default size for a widget type, falling back to a small card. */
export function defaultSize(widgetType: string): { w: number; h: number } {
  return WIDGET_REGISTRY[widgetType]?.defaultSize ?? { w: 3, h: 2 };
}

// ── Summary ──────────────────────────────────────────────────────────────────

export function widgetLabel({ widgetType, config }: Pick<WidgetInstance, 'widgetType' | 'config'>): string {
  const def = WIDGET_REGISTRY[widgetType];
  // A card with a ready-made metric goes by the metric's name, as it does on screen.
  const ready = widgetType === 'custom-card' && !config.metricConfig ? def?.configSchema.metricKey?.options?.find((o) => o.value === (config.metricKey ?? 'active-headcount')) : undefined;
  return config.title ?? ready?.label ?? def?.name ?? widgetType;
}

/** One line per item, for previews, version history and logs. */
export function describeItem(item: ChangeItem): string {
  switch (item.kind) {
    case 'add':
      return `Add "${widgetLabel(item.widget)}"`;
    case 'update':
      return `Change "${widgetLabel(item.before)}"`;
    case 'remove':
      return `Remove "${widgetLabel(item.widget)}"`;
    case 'propose_metric':
      return `Save metric "${item.metric.name}"`;
    case 'schedule_report':
      return `Email a weekly digest to ${item.report.recipients.length} recipient(s)`;
  }
}

export function summariseItems(items: ChangeItem[]): string {
  const counts = { add: 0, update: 0, remove: 0, other: 0 };
  for (const i of items) {
    if (i.kind === 'add' || i.kind === 'update' || i.kind === 'remove') counts[i.kind] += 1;
    else counts.other += 1;
  }
  const parts = [
    counts.add && `${counts.add} added`,
    counts.update && `${counts.update} changed`,
    counts.remove && `${counts.remove} removed`,
    counts.other && `${counts.other} other`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'No changes';
}

// ── Preview ──────────────────────────────────────────────────────────────────

export type PreviewBadge = 'added' | 'changed' | 'removed';

/**
 * The canvas as it would look with the selected items applied. Widgets the
 * change would remove stay visible, marked, so the person can see what goes.
 */
export function buildPreview(
  layout: LayoutConfig,
  items: ChangeItem[],
  selectedIds: readonly string[],
): { widgets: WidgetInstance[]; badges: Record<string, PreviewBadge> } {
  const chosen = items.filter((i): i is LayoutChangeItem => isLayoutItem(i) && selectedIds.includes(i.id));
  const { widgets } = applyLayoutItems(layout, chosen.filter((i) => i.kind !== 'remove'));
  const badges: Record<string, PreviewBadge> = {};
  for (const item of chosen) {
    if (item.kind === 'add') badges[item.widget.id] = 'added';
    else if (item.kind === 'update') badges[item.after.id] = 'changed';
    else if (widgets.some((w) => w.id === item.widget.id)) badges[item.widget.id] = 'removed';
  }
  return { widgets, badges };
}
