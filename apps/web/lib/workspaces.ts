// Agency workspaces (F4.2): copying a dashboard to the client organisations
// a person manages, as a template.

import { z } from 'zod';
import { METRIC_FIELDS } from '@koora/analytics';

export const copyLayoutSchema = z
  .object({
    organisationIds: z.array(z.string().min(1).max(64)).min(1, 'Choose at least one organisation.').max(50),
  })
  .strict();

export const undoCopySchema = z
  .object({
    layoutIds: z.array(z.string().min(1).max(64)).min(1).max(50),
  })
  .strict();

interface WidgetLike {
  id: string;
  widgetType: string;
  config?: {
    title?: string;
    metricConfig?: {
      field?: string;
      groupBy?: string;
      splitBy?: string;
      compareWith?: string;
      dateField?: string;
      filters?: Array<{ field?: string }>;
      rateFilters?: Array<{ field?: string }>;
      denominator?: { field?: string; dateField?: string; filters?: Array<{ field?: string }> };
    };
  };
}

/** Every field a custom card's metric reads. */
function fieldsOf(widget: WidgetLike): string[] {
  const m = widget.config?.metricConfig;
  if (!m) return [];
  return [
    m.field,
    m.groupBy,
    m.splitBy,
    m.compareWith,
    m.dateField,
    ...(m.filters ?? []).map((f) => f.field),
    ...(m.rateFilters ?? []).map((f) => f.field),
    m.denominator?.field,
    m.denominator?.dateField,
    ...(m.denominator?.filters ?? []).map((f) => f.field),
  ].filter((f): f is string => typeof f === 'string' && f.length > 0);
}

/**
 * Widgets that read the source organisation's own custom fields or datasets.
 * They are copied as they are, but show an error in an organisation that has
 * no field with the same key.
 */
export function organisationSpecificWidgets(widgets: WidgetLike[]): string[] {
  return widgets
    .filter((w) => fieldsOf(w).some((f) => !(f in METRIC_FIELDS)))
    .map((w) => w.config?.title || w.id);
}
