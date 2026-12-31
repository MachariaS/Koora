// ── Types ─────────────────────────────────────────────────────────────────────

import type { MetricConfig } from '@koora/analytics';
import type { Target } from './target';
import type { VisualSpec } from './visual';

export type WidgetCategory = 'KPI' | 'CHART' | 'TABLE';

export interface WidgetConfig {
  metric?: string;
  breakdownBy?: string;
  /** 'dashboard' = inherit from FilterBar; otherwise a fixed preset */
  dateRange?: 'dashboard' | '30d' | '90d' | '12m';
  chartType?: 'bar' | 'line';
  limit?: number;
  /** For 'custom-card': key into CUSTOM_CARD_PRESETS (@koora/analytics) */
  metricKey?: string;
  /** For 'custom-card': a fully custom metric definition, takes precedence over metricKey */
  metricConfig?: MetricConfig;
  /** For 'custom-card': display title when metricConfig is set */
  title?: string;
  /** For 'custom-card': keep the card's own period and filters, whatever the dashboard shows. */
  ignoreFilters?: boolean;
  /** For 'custom-card': how the result is drawn. Left out when nothing differs from the defaults. */
  visual?: VisualSpec;
  /** For KPI and custom cards: the number to reach (D2.6). With a breakdown it is for each group. */
  target?: Target;
}

export type ConfigFieldType = 'select' | 'toggle';

export interface ConfigField {
  type: ConfigFieldType;
  label: string;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string | boolean;
}

export type ConfigSchema = Record<string, ConfigField>;

export interface WidgetDefinition {
  id: string;
  name: string;
  description: string;
  category: WidgetCategory;
  defaultSize: { w: number; h: number };
  /** Minimum grid dimensions */
  minSize?: { w: number; h: number };
  configSchema: ConfigSchema;
  /** Analytics API metric key (for single-value widgets) */
  metricKey?: string;
}

// ── Widget instance stored in layoutConfig ────────────────────────────────────

export interface WidgetInstance {
  /** Unique instance ID within the layout */
  id: string;
  /** References WidgetDefinition.id */
  widgetType: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config: WidgetConfig;
}

export interface LayoutConfig {
  widgets: WidgetInstance[];
}

// ── Registry ──────────────────────────────────────────────────────────────────

const DATE_RANGE_FIELD: ConfigField = {
  type: 'select',
  label: 'Date range',
  options: [
    { value: 'dashboard', label: 'Dashboard filter' },
    { value: '30d', label: 'Last 30 days' },
    { value: '90d', label: 'Last 90 days' },
    { value: '12m', label: 'Last 12 months' },
  ],
  defaultValue: 'dashboard',
};

export const WIDGET_REGISTRY: Record<string, WidgetDefinition> = {
  // ── KPI widgets ─────────────────────────────────────────────────────────────

  'kpi-headcount': {
    id: 'kpi-headcount',
    name: 'Total Headcount',
    description: 'Current number of active employees.',
    category: 'KPI',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    metricKey: 'headcount',
    configSchema: {},
  },

  'kpi-hires': {
    id: 'kpi-hires',
    name: 'Hires (Period)',
    description: 'Number of employees who joined in the selected period.',
    category: 'KPI',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    metricKey: 'hires',
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'kpi-attrition': {
    id: 'kpi-attrition',
    name: 'Attrition Rate',
    description: 'Employee attrition as a percentage of average headcount.',
    category: 'KPI',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    metricKey: 'attrition',
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'kpi-time-to-fill': {
    id: 'kpi-time-to-fill',
    name: 'Avg Time to Fill',
    description: 'Average days from role opening to hire, for roles filled in the period.',
    category: 'KPI',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    metricKey: 'timeToFill',
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'kpi-offer-acceptance': {
    id: 'kpi-offer-acceptance',
    name: 'Offer Acceptance Rate',
    description: 'Percentage of extended offers that were accepted.',
    category: 'KPI',
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    metricKey: 'offerAcceptance',
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'custom-card': {
    id: 'custom-card',
    name: 'Custom Metric Card',
    description: 'A configurable KPI card backed by the metric registry.',
    category: 'KPI',
    defaultSize: { w: 3, h: 3 },
    minSize: { w: 2, h: 2 },
    configSchema: {
      metricKey: {
        type: 'select',
        label: 'Metric',
        options: [
          { value: 'active-headcount', label: 'Active Headcount' },
          { value: 'headcount-by-level', label: 'Headcount by Level' },
          { value: 'avg-accepted-offer-salary', label: 'Avg Accepted Offer Salary' },
          { value: 'recent-hires-30d', label: 'Hires' },
          { value: 'offer-acceptance-rate', label: 'Offer Acceptance Rate' },
          { value: 'attrition-rate-12m', label: 'Attrition Rate' },
          { value: 'applications-per-open-role', label: 'Applications per Open Role' },
        ],
        defaultValue: 'active-headcount',
      },
    },
  },

  // ── Chart widgets ────────────────────────────────────────────────────────────

  'chart-headcount-trend': {
    id: 'chart-headcount-trend',
    name: 'Headcount Trend',
    description: 'Headcount month by month as a line chart.',
    category: 'CHART',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    configSchema: {
      dateRange: DATE_RANGE_FIELD,
    },
  },

  'chart-department-breakdown': {
    id: 'chart-department-breakdown',
    name: 'Department Breakdown',
    description: 'Active headcount per department as a horizontal bar chart.',
    category: 'CHART',
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 3 },
    configSchema: {},
  },

  'chart-location-breakdown': {
    id: 'chart-location-breakdown',
    name: 'Location Breakdown',
    description: 'Active headcount per location as a horizontal bar chart.',
    category: 'CHART',
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 3 },
    configSchema: {},
  },

  'chart-workforce-mix': {
    id: 'chart-workforce-mix',
    name: 'Workforce Mix',
    description: 'Active headcount split by employment type or seniority level.',
    category: 'CHART',
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 3 },
    configSchema: {
      breakdownBy: {
        type: 'select',
        label: 'Break down by',
        options: [
          { value: 'employmentType', label: 'Employment type' },
          { value: 'level', label: 'Level / Seniority' },
        ],
        defaultValue: 'employmentType',
      },
    },
  },

  'chart-pipeline-funnel': {
    id: 'chart-pipeline-funnel',
    name: 'Hiring Pipeline',
    description: 'Application funnel across ATS pipeline stages.',
    category: 'CHART',
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 3 },
    configSchema: {},
  },

  'chart-hires-vs-attrition': {
    id: 'chart-hires-vs-attrition',
    name: 'Hires vs Departures',
    description: 'Grouped bar chart comparing monthly hires and departures.',
    category: 'CHART',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'chart-headcount-bridge': {
    id: 'chart-headcount-bridge',
    name: 'Headcount Bridge',
    description: 'How headcount got from the start of the period to its end, month by month, as a waterfall of hires minus leavers.',
    category: 'CHART',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'chart-hires-attrition-rate': {
    id: 'chart-hires-attrition-rate',
    name: 'Hires and Attrition Rate',
    description: 'Monthly hires as columns over the monthly attrition rate as a line, to see whether they move together.',
    category: 'CHART',
    defaultSize: { w: 12, h: 5 },
    minSize: { w: 4, h: 4 },
    configSchema: { dateRange: DATE_RANGE_FIELD },
  },

  'chart-retention-cohorts': {
    id: 'chart-retention-cohorts',
    name: 'Retention by Hire Date',
    description: 'For the hires of each of the last 8 quarters (or 5 years when quarters are small), the share still employed at the end of every period since.',
    category: 'CHART',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 6, h: 3 },
    configSchema: {},
  },

  // ── Table widgets ────────────────────────────────────────────────────────────

  'table-recent-hires': {
    id: 'table-recent-hires',
    name: 'Recent Hires',
    description: 'The most recently joined employees.',
    category: 'TABLE',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    configSchema: {
      limit: {
        type: 'select',
        label: 'Rows to show',
        options: [
          { value: '5', label: '5 rows' },
          { value: '10', label: '10 rows' },
          { value: '20', label: '20 rows' },
        ],
        defaultValue: '10',
      },
    },
  },

  'table-open-roles': {
    id: 'table-open-roles',
    name: 'Open Roles',
    description: 'Current open job requisitions and their application counts.',
    category: 'TABLE',
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    configSchema: {},
  },
};

export const WIDGET_LIST: WidgetDefinition[] = Object.values(WIDGET_REGISTRY);

export const WIDGETS_BY_CATEGORY: Record<WidgetCategory, WidgetDefinition[]> = {
  KPI: WIDGET_LIST.filter((w) => w.category === 'KPI'),
  CHART: WIDGET_LIST.filter((w) => w.category === 'CHART'),
  TABLE: WIDGET_LIST.filter((w) => w.category === 'TABLE'),
};

// ── Default starter layout ────────────────────────────────────────────────────

let _counter = 0;
export function newWidgetId(): string {
  return `w-${Date.now()}-${(++_counter).toString(36)}`;
}

export function makeDefaultLayout(): LayoutConfig {
  return {
    widgets: [
      { id: newWidgetId(), widgetType: 'kpi-headcount',       x: 0,  y: 0, w: 3, h: 2, config: {} },
      { id: newWidgetId(), widgetType: 'kpi-hires',           x: 3,  y: 0, w: 3, h: 2, config: {} },
      { id: newWidgetId(), widgetType: 'kpi-attrition',       x: 6,  y: 0, w: 3, h: 2, config: {} },
      { id: newWidgetId(), widgetType: 'kpi-offer-acceptance', x: 9,  y: 0, w: 3, h: 2, config: {} },
      { id: newWidgetId(), widgetType: 'chart-headcount-trend', x: 0, y: 2, w: 12, h: 4, config: {} },
      { id: newWidgetId(), widgetType: 'chart-department-breakdown', x: 0, y: 6, w: 6, h: 4, config: {} },
      { id: newWidgetId(), widgetType: 'chart-pipeline-funnel', x: 6, y: 6, w: 6, h: 4, config: {} },
    ],
  };
}
