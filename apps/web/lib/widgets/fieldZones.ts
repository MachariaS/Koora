import type { MetricField, MetricModel } from '@koora/analytics';

/**
 * Where a field can go in the card builder's field panel (D2.1). The server
 * checks every card again; these rules only let the panel say why not.
 */
export type Zone = 'values' | 'rows' | 'columns' | 'filters' | 'period';
export type AxisKind = 'none' | 'group' | 'time';

export const DIMENSION_PREFIX = 'dim:';

export interface ZoneState {
  fields: Record<string, MetricField>;
  /** The measured field. */
  field: string;
  /** A field key, `dim:<dimension>`, or '' for none. */
  rows: string;
  columns: string;
  /** A ratio across two datasets, which breaks down only by a shared dimension. */
  crossDataset: boolean;
}

/** The field behind a breakdown: itself, or the dataset's own field for a shared dimension. */
function fieldKeyOf(breakdown: string, { fields, field }: ZoneState): string | undefined {
  if (!breakdown.startsWith(DIMENSION_PREFIX)) return breakdown || undefined;
  const dimension = breakdown.slice(DIMENSION_PREFIX.length);
  const model: MetricModel | undefined = fields[field]?.model;
  return Object.keys(fields).find((k) => fields[k]!.model === model && fields[k]!.dimension === dimension);
}

export function axisKind(breakdown: string, state: ZoneState): AxisKind {
  if (!breakdown) return 'none';
  if (breakdown === `${DIMENSION_PREFIX}month`) return 'time';
  const key = fieldKeyOf(breakdown, state);
  return key && state.fields[key]?.type === 'date' ? 'time' : 'group';
}

/** A date with no period of its own needs a level (day, week, month…) to be grouped by. */
export const needsDateLevel = (key: string, fields: ZoneState['fields']): boolean => fields[key]?.type === 'date' && !fields[key]!.grain;

/** Why a field cannot go in a zone, or undefined when it can. */
export function zoneProblem(zone: Zone, key: string, state: ZoneState): string | undefined {
  const f = state.fields[key];
  if (!f) return 'Unknown field';
  if (zone === 'values') return f.aggregations.length ? undefined : 'This field cannot be counted or added up';
  if (f.model !== state.fields[state.field]?.model) return 'This field is in another dataset';
  if (zone === 'filters') return f.filterable ? undefined : 'This field cannot be filtered';
  if (zone === 'period') {
    if (f.type !== 'date') return 'Needs a date';
    return state.fields[state.field]?.headcount ? 'Headcount is counted as of today, so it has no period' : undefined;
  }
  if (!f.groupable && f.type !== 'date') return 'Needs text, a list or a date';
  if (state.crossDataset) return 'A ratio across two datasets breaks down only by a shared dimension';
  if (zone === 'columns') {
    if (!state.rows) return 'Choose the first breakdown first';
    if (fieldKeyOf(state.rows, state) === key) return 'Already the first breakdown';
    if (f.type === 'date' && axisKind(state.rows, state) === 'time') return 'Only one of the two breakdowns can be by date';
  }
  return undefined;
}

/** Where a click puts a field: the first empty breakdown it fits, then the second, then the value. */
export function bestZone(key: string, state: ZoneState): Zone | undefined {
  const fits = (zone: Zone) => !zoneProblem(zone, key, state);
  if (key === state.field || fieldKeyOf(state.rows, state) === key || key === state.columns) return undefined;
  if (!state.rows && fits('rows')) return 'rows';
  if (fits('columns')) return 'columns';
  if (fits('rows')) return 'rows';
  return (['values', 'filters'] as const).find(fits);
}

/** Both breakdowns after a change: the second moves up when the first goes, and goes when it no longer fits. */
export function settleBreakdowns(rows: string, columns: string, state: ZoneState): { rows: string; columns: string } {
  if (!rows) return { rows: columns, columns: '' };
  if (columns && zoneProblem('columns', columns, { ...state, rows, columns: '' })) return { rows, columns: '' };
  return { rows, columns };
}
