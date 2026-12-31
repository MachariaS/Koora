// Small edits to a card's metric (D3.1): "make it monthly", "only clinical
// staff". The agent names what changes and everything else is kept, so it never
// has to retype, and risk losing, the rest of the definition. Pure: the caller
// still validates and runs the result.

import { z } from 'zod';
import { measuresValues, metricConfigSchema, metricFilterSchema, type MetricConfig, type MetricFieldRegistry, type MetricFilter } from '@koora/analytics';

const shape = metricConfigSchema.shape;

export const metricChangesSchema = z.object({
  field: z.string().optional().describe('Measure another field of the same dataset'),
  aggregation: z.enum(['count', 'sum', 'average', 'min', 'max', 'distinct_count']).optional(),
  groupBy: z.string().nullable().optional().describe('First breakdown. null removes every breakdown'),
  dimension: shape.dimension.unwrap().nullable().optional().describe('First breakdown by a shared dimension, instead of groupBy'),
  splitBy: z.string().nullable().optional().describe('Second breakdown'),
  compareWith: z.string().nullable().optional().describe('Second number field, for a scatter'),
  dateLevel: shape.dateLevel.unwrap().nullable().optional().describe('Period size when a breakdown is a date: "monthly" is month. Needs a date in groupBy or splitBy'),
  dateField: z.string().nullable().optional().describe('The date the period applies to. null removes the period'),
  dateWindow: shape.dateWindow.unwrap().nullable().optional(),
  dateFrom: z.string().optional().describe('YYYY-MM-DD, with dateWindow custom'),
  dateTo: z.string().optional().describe('YYYY-MM-DD, with dateWindow custom'),
  addFilters: z.array(metricFilterSchema).max(10).optional().describe('Each replaces any filter already on the same field'),
  removeFiltersOn: z.array(z.string()).max(10).optional().describe('Field keys to stop filtering by'),
});
export type MetricChanges = z.infer<typeof metricChangesSchema>;

export interface ChangedMetric {
  config: MetricConfig;
  /** Things the person should know about how the change was made. */
  notes: string[];
}

const without = (filters: MetricFilter[], key: string) => filters.filter((f) => f.field !== key);
const has = (filters: MetricFilter[], key: string) => filters.some((f) => f.field === key);
const isDate = (key: string | undefined, fields: MetricFieldRegistry) => Boolean(key && fields[key]?.type === 'date');

/** Applies `changes` to `base`. Throws when one would silently do nothing. */
export function applyMetricChanges(base: MetricConfig, changes: MetricChanges, fields: MetricFieldRegistry): ChangedMetric {
  const config = structuredClone(base);
  const notes: string[] = [];
  const label = (key: string) => fields[key]?.label ?? key;
  const known = (key: string) => {
    if (!fields[key]) throw new Error(`Unknown field: ${key}. Call describe_fields.`);
  };

  const model = fields[base.field]?.model;
  if (changes.field) {
    known(changes.field);
    if (fields[changes.field]!.model !== model) {
      throw new Error(`${changes.field} is in another dataset, so the rest of the card would not fit. Pass a full metricConfig instead.`);
    }
    config.field = changes.field;
  }
  if (changes.aggregation) {
    config.aggregation = changes.aggregation;
    config.rateFilters = [];
    delete config.measure;
    delete config.denominator;
    delete config.percent;
  }

  if (changes.compareWith) {
    known(changes.compareWith);
    config.compareWith = changes.compareWith;
  } else if (changes.compareWith === null || config.compareWith === config.field || !measuresValues(config.aggregation)) {
    delete config.compareWith;
  }

  // ── Breakdowns ──
  if (changes.groupBy && changes.dimension) throw new Error('Break down by groupBy or dimension, not both.');
  if (changes.groupBy) {
    known(changes.groupBy);
    config.groupBy = changes.groupBy;
    delete config.dimension;
  } else if (changes.dimension) {
    config.dimension = changes.dimension;
    delete config.groupBy;
  } else {
    if (changes.groupBy === null) delete config.groupBy;
    if (changes.dimension === null) delete config.dimension;
  }
  if (changes.splitBy) {
    known(changes.splitBy);
    config.splitBy = changes.splitBy;
  } else if (changes.splitBy === null || (!config.groupBy && !config.dimension)) {
    delete config.splitBy;
  }

  const dated = isDate(config.groupBy, fields) || isDate(config.splitBy, fields);
  if (changes.dateLevel) {
    if (!dated) throw new Error('dateLevel only works when a breakdown is a date. Also set groupBy or splitBy to a date field of this dataset.');
    config.dateLevel = changes.dateLevel;
  } else if (changes.dateLevel === null || !dated) {
    delete config.dateLevel;
  }
  const ungrouped = [config.groupBy, config.splitBy].find((k) => k && isDate(k, fields) && !fields[k]!.groupable);
  if (ungrouped && !config.dateLevel) throw new Error(`To break down by ${ungrouped}, also set dateLevel, e.g. month.`);

  // ── Period ──
  if (changes.dateField) {
    known(changes.dateField);
    config.dateField = changes.dateField;
  }
  if (changes.dateWindow) config.dateWindow = changes.dateWindow;
  if (changes.dateFrom) config.dateFrom = changes.dateFrom;
  if (changes.dateTo) config.dateTo = changes.dateTo;
  if (changes.dateField === null || changes.dateWindow === null) {
    delete config.dateWindow;
    if (changes.dateField === null) {
      delete config.dateField;
      if (config.denominator) delete config.denominator.dateField;
    }
  }
  if ((changes.dateFrom || changes.dateTo) && config.dateWindow !== 'custom') {
    throw new Error('dateFrom and dateTo need dateWindow "custom".');
  }
  if (config.dateWindow !== 'custom') {
    delete config.dateFrom;
    delete config.dateTo;
  }
  if (changes.dateWindow && !config.dateField) {
    throw new Error('A period needs a dateField: which date of this dataset it applies to.');
  }
  if (config.comparison?.type === 'previous_period' && (!config.dateField || !config.dateWindow || config.dateWindow === 'all_time')) {
    delete config.comparison;
    notes.push('The comparison with the previous period was removed, as the card has no period now.');
  }

  // ── Filters ──
  for (const key of changes.removeFiltersOn ?? []) {
    const found = has(config.filters, key) || has(config.rateFilters, key) || has(config.denominator?.filters ?? [], key);
    if (!found) throw new Error(`The card has no filter on ${key}.`);
    config.filters = without(config.filters, key);
    config.rateFilters = without(config.rateFilters, key);
    if (config.denominator) config.denominator.filters = without(config.denominator.filters, key);
  }

  const added = changes.addFilters ?? [];
  if (new Set(added.map((f) => f.field)).size !== added.length) {
    throw new Error('Pass one filter per field: use "in" for several values or "between" for a range.');
  }
  const bottom = config.denominator;
  const bottomModel = bottom && fields[bottom.field]?.model;
  for (const filter of added) {
    const key = filter.field;
    known(key);
    const onTop = fields[key]!.model === model;
    const onBottom = bottom !== undefined && fields[key]!.model === bottomModel;
    if (!onTop && !onBottom) throw new Error(`${key} is in another dataset, so it cannot filter this card.`);

    // In a rate, what decides the numerator stays in the numerator.
    if (onTop && has(config.rateFilters, key) && !has(config.filters, key)) {
      config.rateFilters = [...without(config.rateFilters, key), filter];
      continue;
    }
    // A filter only the top had is what makes it the top: exits ÷ everyone.
    const topOnly = onTop && has(config.filters, key) && bottom !== undefined && !has(bottom.filters, key);
    if (onTop) config.filters = [...without(config.filters, key), filter];
    if (onBottom && !topOnly) bottom!.filters = [...without(bottom!.filters, key), filter];
    if (bottom && (!onBottom || topOnly)) notes.push(`The filter on ${label(key)} applies to the top of the ratio only, not to what it is divided by.`);
    if (bottom && !onTop) notes.push(`The filter on ${label(key)} applies only to what the ratio is divided by.`);
  }

  return { config, notes };
}
