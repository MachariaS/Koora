'use client';

import { useEffect, useMemo, useState } from 'react';
import { compactVisual, PRESETS_WITH_BREAKDOWN, type VisualSpec } from '@koora/agent/visual';
import { CardAppearance } from './CardAppearance';
import { WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';
import {
  CLIENT_METRIC_FIELDS,
  modelLabel,
  AGGREGATION_LABELS,
  OPERATOR_LABELS,
  DATE_WINDOW_LABELS,
  operatorsFor,
} from '@/lib/widgets/metricFieldOptions';
import type { MetricConfig, MetricField, MetricFilter, MetricOperator, MetricModel, Aggregation } from '@koora/analytics';

interface Props {
  widget: WidgetInstance;
  onApply: (config: WidgetConfig) => void;
  onClose: () => void;
}

type Mode = 'preset' | 'custom';
type DateWindow = MetricConfig['dateWindow'];
type ComparisonType = 'none' | 'previous_period' | 'target';
type FilterTarget = 'filters' | 'rateFilters' | 'denominatorFilters';
type SimpleAggregation = Exclude<Aggregation, 'rate' | 'ratio'>;

/** Aggregations one side of a ratio can use. */
function simpleAggregations(field: MetricField | undefined): SimpleAggregation[] {
  return (field?.aggregations ?? []).filter((a): a is SimpleAggregation => a !== 'rate' && a !== 'ratio');
}

interface FilterDraft {
  field: string;
  operator: MetricOperator;
  value: string;
  valueTo: string;
  valueList: string[];
}

const FIELD_CLASS =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none';
const CHIP_CLASS =
  'rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs text-white focus:border-teal-500 focus:outline-none';
const CORE_MODELS: MetricModel[] = ['employee', 'pipelineRole', 'application', 'offer'];

type FieldRegistry = Record<string, MetricField>;

const DIMENSION_PREFIX = 'dim:';
// Mirrors DIMENSION_LABELS in @koora/db, which client code cannot import.
const DIMENSION_OPTIONS = [
  { value: 'department', label: 'Department' },
  { value: 'location', label: 'Location' },
  { value: 'month', label: 'Month' },
  { value: 'employee', label: 'Employee ID' },
  { value: 'manager', label: 'Manager' },
] as const;

function defaultFilterDraft(model: MetricModel, fields: FieldRegistry): FilterDraft | null {
  const entry = Object.entries(fields).find(([, f]) => f.model === model && f.filterable);
  if (!entry) return null;
  const [field, f] = entry;
  return { field, operator: operatorsFor(f)[0]!, value: '', valueTo: '', valueList: [] };
}

function filterToDraft(filter: MetricFilter): FilterDraft {
  const draft: FilterDraft = { field: filter.field, operator: filter.operator, value: '', valueTo: '', valueList: [] };
  if (filter.operator === 'between' && Array.isArray(filter.value)) {
    draft.value = String(filter.value[0] ?? '');
    draft.valueTo = String(filter.value[1] ?? '');
  } else if ((filter.operator === 'in' || filter.operator === 'not_in') && Array.isArray(filter.value)) {
    draft.valueList = filter.value.map(String);
  } else if (filter.value !== undefined) {
    draft.value = String(filter.value);
  }
  return draft;
}

function draftToFilter(draft: FilterDraft, fields: FieldRegistry): MetricFilter | null {
  const field = fields[draft.field];
  if (!field) return null;
  const { operator } = draft;

  if (operator === 'is_null' || operator === 'is_not_null') {
    return { field: draft.field, operator };
  }
  if (operator === 'in' || operator === 'not_in') {
    if (draft.valueList.length === 0) return null;
    return { field: draft.field, operator, value: draft.valueList };
  }
  if (operator === 'between') {
    if (!draft.value || !draft.valueTo) return null;
    const toVal = (v: string): string | number => (field.type === 'number' ? Number(v) : v);
    return { field: draft.field, operator, value: [toVal(draft.value), toVal(draft.valueTo)] };
  }
  if (!draft.value) return null;
  const value: string | number = field.type === 'number' ? Number(draft.value) : draft.value;
  return { field: draft.field, operator, value };
}

function FilterRow({
  draft,
  fields,
  fieldOptions,
  onChange,
  onRemove,
}: {
  draft: FilterDraft;
  fields: FieldRegistry;
  fieldOptions: Array<[string, MetricField]>;
  onChange: (draft: FilterDraft) => void;
  onRemove: () => void;
}) {
  const field = fields[draft.field];
  const ops = field ? operatorsFor(field) : [];
  const inputType = field?.type === 'number' ? 'number' : field?.type === 'date' ? 'date' : 'text';

  function handleFieldChange(newFieldKey: string) {
    const f = fields[newFieldKey];
    if (!f) return;
    onChange({ field: newFieldKey, operator: operatorsFor(f)[0]!, value: '', valueTo: '', valueList: [] });
  }

  function handleOperatorChange(op: MetricOperator) {
    onChange({ ...draft, operator: op, value: '', valueTo: '', valueList: [] });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-800/50 p-2">
      <select value={draft.field} onChange={(e) => handleFieldChange(e.target.value)} className={CHIP_CLASS}>
        {fieldOptions.map(([key, f]) => (
          <option key={key} value={key}>{f.label}</option>
        ))}
      </select>

      <select
        value={draft.operator}
        onChange={(e) => handleOperatorChange(e.target.value as MetricOperator)}
        className={CHIP_CLASS}
      >
        {ops.map((op) => (
          <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>
        ))}
      </select>

      {draft.operator === 'is_null' || draft.operator === 'is_not_null' ? null : draft.operator === 'in' ||
        draft.operator === 'not_in' ? (
        <div className="flex flex-wrap gap-1">
          {(field?.enumValues ?? []).map((ev) => {
            const selected = draft.valueList.includes(ev);
            return (
              <button
                key={ev}
                type="button"
                onClick={() =>
                  onChange({
                    ...draft,
                    valueList: selected ? draft.valueList.filter((v) => v !== ev) : [...draft.valueList, ev],
                  })
                }
                className={[
                  'rounded-full px-2 py-0.5 text-xs',
                  selected ? 'bg-teal-600 text-white' : 'bg-neutral-700 text-neutral-300 hover:bg-neutral-600',
                ].join(' ')}
              >
                {ev}
              </button>
            );
          })}
        </div>
      ) : draft.operator === 'between' ? (
        <div className="flex items-center gap-1">
          <input
            type={inputType}
            value={draft.value}
            onChange={(e) => onChange({ ...draft, value: e.target.value })}
            className={`w-24 ${CHIP_CLASS}`}
          />
          <span className="text-xs text-neutral-500">and</span>
          <input
            type={inputType}
            value={draft.valueTo}
            onChange={(e) => onChange({ ...draft, valueTo: e.target.value })}
            className={`w-24 ${CHIP_CLASS}`}
          />
        </div>
      ) : field?.type === 'enum' ? (
        <select value={draft.value} onChange={(e) => onChange({ ...draft, value: e.target.value })} className={CHIP_CLASS}>
          <option value="">Select…</option>
          {(field.enumValues ?? []).map((ev) => (
            <option key={ev} value={ev}>{ev}</option>
          ))}
        </select>
      ) : (
        <input
          type={inputType}
          value={draft.value}
          onChange={(e) => onChange({ ...draft, value: e.target.value })}
          placeholder="Value"
          className={`w-28 ${CHIP_CLASS}`}
        />
      )}

      <button
        type="button"
        onClick={onRemove}
        className="ml-auto flex h-5 w-5 items-center justify-center rounded text-neutral-500 hover:bg-red-900/40 hover:text-red-400"
      >
        <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M2 2l8 8M10 2L2 10" />
        </svg>
      </button>
    </div>
  );
}

export function CustomCardBuilder({ widget, onApply, onClose }: Props) {
  const presetOptions = WIDGET_REGISTRY['custom-card']!.configSchema.metricKey?.options ?? [];
  const initial = widget.config;
  const initialCustom = initial.metricConfig;

  const [mode, setMode] = useState<Mode>(initialCustom ? 'custom' : 'preset');
  const [metricKey, setMetricKey] = useState(initial.metricKey ?? presetOptions[0]?.value ?? 'active-headcount');

  const [ignoreFilters, setIgnoreFilters] = useState(initial.ignoreFilters ?? false);
  const [visual, setVisual] = useState<VisualSpec>(compactVisual(initial.visual) ?? {});
  const [title, setTitle] = useState(initial.title ?? '');
  const [field, setField] = useState(initialCustom?.field ?? 'employee.count');
  const [aggregation, setAggregation] = useState<Aggregation>(initialCustom?.aggregation ?? 'count');
  const [filters, setFilters] = useState<FilterDraft[]>(() => (initialCustom?.filters ?? []).map(filterToDraft));
  const [rateFilters, setRateFilters] = useState<FilterDraft[]>(() => (initialCustom?.rateFilters ?? []).map(filterToDraft));
  // A field key, or `dim:<dimension>` for a shared dimension (F3.3).
  const [groupBy, setGroupBy] = useState(
    initialCustom?.dimension ? `${DIMENSION_PREFIX}${initialCustom.dimension}` : (initialCustom?.groupBy ?? ''),
  );
  const [dateField, setDateField] = useState(initialCustom?.dateField ?? '');
  const [dateWindow, setDateWindow] = useState<DateWindow>(initialCustom?.dateWindow ?? 'all_time');
  const [dateFrom, setDateFrom] = useState(initialCustom?.dateFrom ?? '');
  const [dateTo, setDateTo] = useState(initialCustom?.dateTo ?? '');
  const [comparisonType, setComparisonType] = useState<ComparisonType>(initialCustom?.comparison?.type ?? 'none');
  const [comparisonTarget, setComparisonTarget] = useState(String(initialCustom?.comparison?.target ?? ''));
  // Ratio (F3.4): the top is `field` + `filters` measured by `measure`; the bottom is its own metric.
  const [measure, setMeasure] = useState<SimpleAggregation>(initialCustom?.measure ?? 'count');
  const [denField, setDenField] = useState(initialCustom?.denominator?.field ?? 'employee.count');
  const [denAggregation, setDenAggregation] = useState<SimpleAggregation>(initialCustom?.denominator?.aggregation ?? 'count');
  const [denFilters, setDenFilters] = useState<FilterDraft[]>(() => (initialCustom?.denominator?.filters ?? []).map(filterToDraft));
  const [denDateField, setDenDateField] = useState(initialCustom?.denominator?.dateField ?? '');
  const [percent, setPercent] = useState(initialCustom?.percent ?? false);

  // Built-in fields, plus this organisation's custom fields (F3.1).
  const [fields, setFields] = useState<FieldRegistry>(CLIENT_METRIC_FIELDS);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/metric-fields')
      .then((res) =>
        res.ok
          ? (res.json() as Promise<{
              fields: FieldRegistry;
              builtinDimensions?: Record<string, MetricField['dimension']>;
              canSeeRestricted?: boolean;
            }>)
          : null,
      )
      .then((data) => {
        if (cancelled || !data) return;
        // Restricted fields (F3.6) are only offered to Owners and Admins.
        const builtin = Object.fromEntries(
          Object.entries(CLIENT_METRIC_FIELDS)
            .filter(([, f]) => data.canSeeRestricted || !f.restricted)
            .map(([k, f]) => [k, data.builtinDimensions?.[k] ? { ...f, dimension: data.builtinDimensions[k] } : f]),
        );
        setFields({ ...builtin, ...data.fields });
      })
      .catch(() => {
        // Built-in fields still work without the custom ones.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentField = fields[field];
  const model = currentField?.model;
  // Core datasets first, then the organisation's own datasets (F3.2).
  const models = useMemo(
    () => [...CORE_MODELS, ...[...new Set(Object.values(fields).map((f) => f.model))].filter((m) => !CORE_MODELS.includes(m)).sort()],
    [fields],
  );

  const fieldsForModel = useMemo(
    () => Object.entries(fields).filter(([, f]) => f.model === model),
    [fields, model],
  );
  const measurableFields = useMemo(
    () => Object.entries(fields).filter(([, f]) => f.aggregations.length > 0),
    [fields],
  );
  const filterableFields = fieldsForModel.filter(([, f]) => f.filterable);
  const dateFields = fieldsForModel.filter(([, f]) => f.type === 'date');

  const isRatio = aggregation === 'ratio';
  const denModel = fields[denField]?.model;
  const denFieldsForModel = Object.entries(fields).filter(([, f]) => f.model === denModel);
  const denFilterableFields = denFieldsForModel.filter(([, f]) => f.filterable);
  const denDateFields = denFieldsForModel.filter(([, f]) => f.type === 'date');
  // A ratio across two datasets breaks down only by a shared dimension (F3.3).
  const groupableFields = isRatio && denModel !== model ? [] : fieldsForModel.filter(([, f]) => f.groupable);
  const sharedDimensions = useMemo(() => {
    const has = (m: MetricModel | undefined, d: string) => Object.values(fields).some((f) => f.model === m && f.dimension === d);
    return DIMENSION_OPTIONS.filter((d) => has(model, d.value) && (!isRatio || has(denModel, d.value)));
  }, [fields, model, denModel, isRatio]);

  function handleFieldChange(newField: string) {
    const f = fields[newField];
    if (!f) return;
    const modelChanged = f.model !== model;
    setField(newField);
    if (aggregation === 'ratio') {
      if (!simpleAggregations(f).includes(measure)) setMeasure(simpleAggregations(f)[0] ?? 'count');
    } else if (!f.aggregations.includes(aggregation)) {
      setAggregation(f.aggregations[0] ?? 'count');
    }
    if (modelChanged) {
      setFilters([]);
      setRateFilters([]);
      setGroupBy('');
      setDateField('');
    }
  }

  function handleAggregationChange(next: Aggregation) {
    setAggregation(next);
    if (next === 'ratio') {
      if (!simpleAggregations(currentField).includes(measure)) setMeasure(simpleAggregations(currentField)[0] ?? 'count');
      if (fields[denField]?.model !== model && !groupBy.startsWith(DIMENSION_PREFIX)) setGroupBy('');
    }
  }

  function handleDenFieldChange(newField: string) {
    const f = fields[newField];
    if (!f) return;
    setDenField(newField);
    if (!simpleAggregations(f).includes(denAggregation)) setDenAggregation(simpleAggregations(f)[0] ?? 'count');
    if (f.model !== denModel) {
      setDenFilters([]);
      setDenDateField('');
    }
    if (f.model !== model && !groupBy.startsWith(DIMENSION_PREFIX)) setGroupBy('');
  }

  const setters: Record<FilterTarget, React.Dispatch<React.SetStateAction<FilterDraft[]>>> = {
    filters: setFilters,
    rateFilters: setRateFilters,
    denominatorFilters: setDenFilters,
  };

  function addFilter(target: FilterTarget) {
    const forModel = target === 'denominatorFilters' ? denModel : model;
    if (!forModel) return;
    const draft = defaultFilterDraft(forModel, fields);
    if (!draft) return;
    setters[target]((prev) => [...prev, draft]);
  }

  function updateFilter(target: FilterTarget, index: number, draft: FilterDraft) {
    setters[target]((prev) => prev.map((f, i) => (i === index ? draft : f)));
  }

  function removeFilter(target: FilterTarget, index: number) {
    setters[target]((prev) => prev.filter((_, i) => i !== index));
  }

  function buildMetricConfig(): MetricConfig {
    const config: MetricConfig = {
      field,
      aggregation,
      filters: filters.map((d) => draftToFilter(d, fields)).filter((f): f is MetricFilter => f !== null),
      rateFilters:
        aggregation === 'rate' ? rateFilters.map((d) => draftToFilter(d, fields)).filter((f): f is MetricFilter => f !== null) : [],
    };
    if (aggregation === 'ratio') {
      config.measure = measure;
      config.denominator = {
        field: denField,
        aggregation: denAggregation,
        filters: denFilters.map((d) => draftToFilter(d, fields)).filter((f): f is MetricFilter => f !== null),
        ...(dateField && denDateField ? { dateField: denDateField } : {}),
      };
      if (percent) config.percent = true;
    }
    if (groupBy.startsWith(DIMENSION_PREFIX)) {
      if (sharedDimensions.some((d) => `${DIMENSION_PREFIX}${d.value}` === groupBy)) {
        config.dimension = groupBy.slice(DIMENSION_PREFIX.length) as MetricConfig['dimension'];
      }
    } else if (groupBy) config.groupBy = groupBy;
    if (dateField) {
      config.dateField = dateField;
      config.dateWindow = dateWindow;
      if (dateWindow === 'custom') {
        config.dateFrom = dateFrom;
        config.dateTo = dateTo;
      }
    }
    if (comparisonType !== 'none') {
      config.comparison = {
        type: comparisonType,
        ...(comparisonType === 'target' ? { target: Number(comparisonTarget) || 0 } : {}),
      };
    }
    return config;
  }

  function handleApply() {
    const savedVisual = compactVisual(visual);
    const shared = { ...(ignoreFilters ? { ignoreFilters: true } : {}), ...(savedVisual ? { visual: savedVisual } : {}) };
    if (mode === 'preset') {
      onApply({ metricKey, ...shared });
      return;
    }
    const metricConfig = buildMetricConfig();
    const defaultTitle = isRatio
      ? `${currentField?.label ?? field} per ${fields[denField]?.label ?? denField}`
      : `${AGGREGATION_LABELS[aggregation]} of ${currentField?.label ?? field}`;
    onApply({ metricConfig, title: title.trim() || defaultTitle, ...shared });
  }

  // What the chart settings apply to: nothing, groups, or periods.
  const breakdownKind =
    mode === 'preset'
      ? PRESETS_WITH_BREAKDOWN.includes(metricKey) ? 'group' : 'none'
      : !groupBy
        ? 'none'
        : groupBy === `${DIMENSION_PREFIX}month` || fields[groupBy]?.grain ? 'time' : 'group';

  const showRateFilters = aggregation === 'rate';
  const canComparePeriod = Boolean(dateField) && dateWindow !== 'all_time';
  const denominatorMeasurable = measurableFields.filter(([, f]) => simpleAggregations(f).length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Configure — Custom Metric Card</h2>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-200">
            <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        <div className="mb-5 flex gap-2">
          <button
            type="button"
            onClick={() => setMode('preset')}
            className={[
              'flex-1 rounded-lg px-3 py-2 text-sm font-medium transition',
              mode === 'preset' ? 'bg-teal-600 text-white' : 'border border-neutral-700 text-neutral-400 hover:text-neutral-200',
            ].join(' ')}
          >
            Preset
          </button>
          <button
            type="button"
            onClick={() => setMode('custom')}
            className={[
              'flex-1 rounded-lg px-3 py-2 text-sm font-medium transition',
              mode === 'custom' ? 'bg-teal-600 text-white' : 'border border-neutral-700 text-neutral-400 hover:text-neutral-200',
            ].join(' ')}
          >
            Custom
          </button>
        </div>

        {mode === 'preset' ? (
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Metric</span>
            <select value={metricKey} onChange={(e) => setMetricKey(e.target.value)} className={FIELD_CLASS}>
              {presetOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-neutral-400">Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`${AGGREGATION_LABELS[aggregation]} of ${currentField?.label ?? ''}`}
                className={FIELD_CLASS}
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-400">Field</span>
                <select value={field} onChange={(e) => handleFieldChange(e.target.value)} className={FIELD_CLASS}>
                  {models.map((m) => {
                    const opts = measurableFields.filter(([, f]) => f.model === m);
                    if (opts.length === 0) return null;
                    return (
                      <optgroup key={m} label={modelLabel(m, fields)}>
                        {opts.map(([key, f]) => (
                          <option key={key} value={key}>{f.label}</option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-400">Aggregation</span>
                <select
                  value={aggregation}
                  onChange={(e) => handleAggregationChange(e.target.value as Aggregation)}
                  className={FIELD_CLASS}
                >
                  {(currentField?.aggregations ?? []).map((agg) => (
                    <option key={agg} value={agg}>{AGGREGATION_LABELS[agg]}</option>
                  ))}
                  {simpleAggregations(currentField).length > 0 && (
                    <option value="ratio">{AGGREGATION_LABELS.ratio}</option>
                  )}
                </select>
              </label>
            </div>

            {isRatio && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-400">Top (A): measure {currentField?.label.toLowerCase()} by</span>
                <select value={measure} onChange={(e) => setMeasure(e.target.value as SimpleAggregation)} className={FIELD_CLASS}>
                  {simpleAggregations(currentField).map((agg) => (
                    <option key={agg} value={agg}>{AGGREGATION_LABELS[agg]}</option>
                  ))}
                </select>
              </label>
            )}

            {showRateFilters && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-neutral-400">Numerator: where… (rate %)</span>
                  <button type="button" onClick={() => addFilter('rateFilters')} className="text-xs text-teal-500 hover:underline">
                    + Add condition
                  </button>
                </div>
                {rateFilters.length === 0 && <p className="text-xs text-neutral-500">No conditions — rate will be 0%.</p>}
                {rateFilters.map((draft, i) => (
                  <FilterRow
                    fields={fields}
                    key={i}
                    draft={draft}
                    fieldOptions={filterableFields}
                    onChange={(d) => updateFilter('rateFilters', i, d)}
                    onRemove={() => removeFilter('rateFilters', i)}
                  />
                ))}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-400">
                  {showRateFilters ? 'Denominator: where…' : isRatio ? 'Top (A): where…' : 'Filters'}
                </span>
                <button type="button" onClick={() => addFilter('filters')} className="text-xs text-teal-500 hover:underline">
                  + Add filter
                </button>
              </div>
              {filters.length === 0 && <p className="text-xs text-neutral-500">No filters — all records included.</p>}
              {filters.map((draft, i) => (
                <FilterRow
                  fields={fields}
                  key={i}
                  draft={draft}
                  fieldOptions={filterableFields}
                  onChange={(d) => updateFilter('filters', i, d)}
                  onRemove={() => removeFilter('filters', i)}
                />
              ))}
            </div>

            {isRatio && (
              <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
                <span className="text-xs font-semibold text-neutral-300">Divided by (B)</span>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-neutral-400">Field</span>
                    <select value={denField} onChange={(e) => handleDenFieldChange(e.target.value)} className={FIELD_CLASS}>
                      {models.map((m) => {
                        const opts = denominatorMeasurable.filter(([, f]) => f.model === m);
                        if (opts.length === 0) return null;
                        return (
                          <optgroup key={m} label={modelLabel(m, fields)}>
                            {opts.map(([key, f]) => (
                              <option key={key} value={key}>{f.label}</option>
                            ))}
                          </optgroup>
                        );
                      })}
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-neutral-400">Aggregation</span>
                    <select
                      value={denAggregation}
                      onChange={(e) => setDenAggregation(e.target.value as SimpleAggregation)}
                      className={FIELD_CLASS}
                    >
                      {simpleAggregations(fields[denField]).map((agg) => (
                        <option key={agg} value={agg}>{AGGREGATION_LABELS[agg]}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-neutral-400">B: where…</span>
                    <button type="button" onClick={() => addFilter('denominatorFilters')} className="text-xs text-teal-500 hover:underline">
                      + Add filter
                    </button>
                  </div>
                  {denFilters.map((draft, i) => (
                    <FilterRow
                      fields={fields}
                      key={i}
                      draft={draft}
                      fieldOptions={denFilterableFields}
                      onChange={(d) => updateFilter('denominatorFilters', i, d)}
                      onRemove={() => removeFilter('denominatorFilters', i)}
                    />
                  ))}
                </div>

                {dateField && denDateFields.length > 0 && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-neutral-400">Apply the date range to B too, using</span>
                    <select value={denDateField} onChange={(e) => setDenDateField(e.target.value)} className={FIELD_CLASS}>
                      <option value="">No: B counts every matching record today</option>
                      {denDateFields.map(([key, f]) => (
                        <option key={key} value={key}>{f.label}</option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="flex items-center gap-2 text-xs text-neutral-300">
                  <input type="checkbox" checked={percent} onChange={(e) => setPercent(e.target.checked)} />
                  Show as a percentage (A ÷ B × 100)
                </label>
                {model && denModel && model !== denModel && sharedDimensions.length === 0 && (
                  <p className="text-xs text-neutral-500">
                    A and B come from different datasets with no shared dimension, so this ratio has no breakdown. Link a
                    column such as location in Settings → Shared dimensions.
                  </p>
                )}
              </div>
            )}

            {(groupableFields.length > 0 || sharedDimensions.length > 0) && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-400">Group by (breakdown)</span>
                <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={FIELD_CLASS}>
                  <option value="">None</option>
                  {groupableFields.length > 0 && (
                    <optgroup label="Fields">
                      {groupableFields.map(([key, f]) => (
                        <option key={key} value={key}>{f.grain ? `${f.label} (by ${f.grain})` : f.label}</option>
                      ))}
                    </optgroup>
                  )}
                  {sharedDimensions.length > 0 && (
                    <optgroup label="Shared dimensions">
                      {sharedDimensions.map((d) => (
                        <option key={d.value} value={`${DIMENSION_PREFIX}${d.value}`}>{d.label} (shared)</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
            )}

            {dateFields.length > 0 && (
              <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-neutral-400">Date field</span>
                  <select value={dateField} onChange={(e) => setDateField(e.target.value)} className={FIELD_CLASS}>
                    <option value="">None</option>
                    {dateFields.map(([key, f]) => (
                      <option key={key} value={key}>{f.label}</option>
                    ))}
                  </select>
                </label>

                {dateField && (
                  <>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-neutral-400">Date range</span>
                      <select
                        value={dateWindow}
                        onChange={(e) => setDateWindow(e.target.value as DateWindow)}
                        className={FIELD_CLASS}
                      >
                        {Object.entries(DATE_WINDOW_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>{label}</option>
                        ))}
                      </select>
                    </label>

                    {dateWindow === 'custom' && (
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1.5">
                          <span className="text-xs font-medium text-neutral-400">From</span>
                          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={FIELD_CLASS} />
                        </label>
                        <label className="block space-y-1.5">
                          <span className="text-xs font-medium text-neutral-400">To</span>
                          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={FIELD_CLASS} />
                        </label>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="space-y-3 rounded-lg border border-neutral-800 p-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-neutral-400">Compare against</span>
                <select
                  value={comparisonType}
                  onChange={(e) => setComparisonType(e.target.value as ComparisonType)}
                  className={FIELD_CLASS}
                >
                  <option value="none">None</option>
                  <option value="previous_period" disabled={!canComparePeriod}>
                    Previous period{canComparePeriod ? '' : ' (requires a date range)'}
                  </option>
                  <option value="target">Target value</option>
                </select>
              </label>

              {comparisonType === 'target' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-neutral-400">Target value</span>
                  <input
                    type="number"
                    value={comparisonTarget}
                    onChange={(e) => setComparisonTarget(e.target.value)}
                    className={FIELD_CLASS}
                  />
                </label>
              )}
            </div>
          </div>
        )}

        <CardAppearance value={visual} breakdown={breakdownKind} additive={mode === 'preset' || aggregation === 'count' || aggregation === 'sum'} onChange={setVisual} />

        <label className="mt-5 flex items-start gap-2 rounded-lg border border-neutral-800 p-3">
          <input
            type="checkbox"
            checked={ignoreFilters}
            onChange={(e) => setIgnoreFilters(e.target.checked)}
            className="mt-0.5 accent-teal-500"
          />
          <span>
            <span className="block text-sm text-neutral-200">Ignore dashboard filters</span>
            <span className="block text-xs text-neutral-500">
              Keep this card&apos;s own period and show every department. When off, the dashboard&apos;s dates replace
              the card&apos;s period. A badge on the card says when it ignores the filters.
            </span>
          </span>
        </label>

        <div className="mt-6 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">
            Cancel
          </button>
          <button onClick={handleApply} className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500">
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
