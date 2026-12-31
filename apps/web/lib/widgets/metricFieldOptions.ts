// Client-safe mirror of packages/analytics/src/metrics.ts's METRIC_FIELDS.
//
// This is a deliberate, documented duplication — not an import — because
// @koora/analytics imports `{ prisma } from '@koora/db'` at module top,
// which would pull @prisma/client into the browser bundle. The server is the
// single source of truth: executeMetric() re-validates every field, model,
// aggregation and operator against the real METRIC_FIELDS registry, so any
// drift here only affects the builder UI, never security.
//
// Keep in sync with packages/analytics/src/metrics.ts's METRIC_FIELDS.

import type { CoreModel, MetricField, MetricModel, FieldValueType, Aggregation, MetricOperator } from '@koora/analytics';

export const CLIENT_METRIC_FIELDS: Record<string, MetricField> = {
  'employee.count': { label: 'Employee count', model: 'employee', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'employee.headcount': { label: 'Headcount', model: 'employee', column: null, type: 'number', aggregations: ['count'], groupable: false, filterable: false, format: 'number', headcount: true },
  'employee.department': { label: 'Department', model: 'employee', column: 'department', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },
  'employee.level': { label: 'Level', model: 'employee', column: 'level', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },
  'employee.location': { label: 'Location', model: 'employee', column: 'location', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },
  'employee.employmentType': { label: 'Employment type', model: 'employee', column: 'employmentType', type: 'enum', aggregations: ['distinct_count'], groupable: true, filterable: true, enumValues: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'] },
  'employee.status': { label: 'Employee status', model: 'employee', column: 'status', type: 'enum', aggregations: ['distinct_count'], groupable: true, filterable: true, enumValues: ['ACTIVE', 'INACTIVE', 'ON_LEAVE'] },
  'employee.startDate': { label: 'Start date', model: 'employee', column: 'startDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.endDate': { label: 'End date', model: 'employee', column: 'endDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.tenureYears': { label: 'Length of service (years)', model: 'employee', column: null, type: 'number', aggregations: ['average', 'min', 'max'], groupable: false, filterable: true, format: 'number' },

  'pipelineRole.count': { label: 'Open role count', model: 'pipelineRole', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'pipelineRole.status': { label: 'Role status', model: 'pipelineRole', column: 'status', type: 'enum', aggregations: ['distinct_count'], groupable: true, filterable: true, enumValues: ['OPEN', 'FILLED', 'CLOSED', 'ON_HOLD'] },
  'pipelineRole.department': { label: 'Role department', model: 'pipelineRole', column: 'department', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },
  'pipelineRole.openedAt': { label: 'Role opened date', model: 'pipelineRole', column: 'openedAt', type: 'date', aggregations: [], groupable: false, filterable: true },

  'pipelineRole.filledAt': { label: 'Role filled date', model: 'pipelineRole', column: 'filledAt', type: 'date', aggregations: [], groupable: false, filterable: true },
  'pipelineRole.daysToFill': { label: 'Days to fill', model: 'pipelineRole', column: null, type: 'number', aggregations: ['average', 'min', 'max'], groupable: false, filterable: true, format: 'number' },

  'application.count': { label: 'Application count', model: 'application', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'application.stage': { label: 'Pipeline stage', model: 'application', column: 'stage', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },
  'application.status': { label: 'Application status', model: 'application', column: 'status', type: 'enum', aggregations: ['distinct_count'], groupable: true, filterable: true, enumValues: ['ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN'] },
  'application.source': { label: 'Source', model: 'application', column: 'source', type: 'string', aggregations: ['distinct_count'], groupable: true, filterable: true },

  'offer.count': { label: 'Offer count', model: 'offer', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'offer.baseSalary': { label: 'Offer base salary', model: 'offer', column: 'baseSalary', type: 'number', aggregations: ['sum', 'average', 'min', 'max'], groupable: false, filterable: true, format: 'currency', restricted: true },
  'offer.status': { label: 'Offer status', model: 'offer', column: 'status', type: 'enum', aggregations: ['distinct_count'], groupable: true, filterable: true, enumValues: ['PENDING', 'ACCEPTED', 'DECLINED', 'RESCINDED'] },
  'offer.extendedAt': { label: 'Offer extended date', model: 'offer', column: 'extendedAt', type: 'date', aggregations: [], groupable: false, filterable: true },
};

export const MODEL_LABELS: Record<CoreModel, string> = {
  employee: 'Employees',
  pipelineRole: 'Pipeline Roles',
  application: 'Applications',
  offer: 'Offers',
};

/** A dataset's name: a core label, or a custom dataset's own name (F3.2). */
export function modelLabel(model: MetricModel, fields: Record<string, MetricField>): string {
  return (MODEL_LABELS as Record<string, string>)[model] ?? fields[`${model}.count`]?.modelLabel ?? model;
}

export const AGGREGATION_LABELS: Record<Aggregation, string> = {
  count: 'Count',
  sum: 'Sum',
  average: 'Average',
  min: 'Minimum',
  max: 'Maximum',
  rate: 'Rate (%)',
  distinct_count: 'Distinct count',
  ratio: 'Ratio (A ÷ B)',
};

export const OPERATOR_LABELS: Record<MetricOperator, string> = {
  equals: 'is',
  not_equals: 'is not',
  in: 'is one of',
  not_in: 'is not one of',
  contains: 'contains',
  greater_than: 'is greater than',
  less_than: 'is less than',
  between: 'is between',
  is_null: 'is empty',
  is_not_null: 'is not empty',
};

export const DATE_WINDOW_LABELS: Record<string, string> = {
  last_7: 'Last 7 days',
  last_30: 'Last 30 days',
  last_90: 'Last 90 days',
  last_365: 'Last 365 days',
  this_year: 'This year',
  all_time: 'All time',
  custom: 'Custom range',
};

// Mirrors DIMENSION_LABELS in @koora/db, which client code cannot import.
export const DIMENSION_OPTIONS = [
  { value: 'department', label: 'Department' },
  { value: 'location', label: 'Location' },
  { value: 'month', label: 'Month' },
  { value: 'employee', label: 'Employee ID' },
  { value: 'manager', label: 'Manager' },
] as const;

/** Operators offered for a given field, based on its type and whether it has enumValues. */
export function operatorsFor(field: MetricField): MetricOperator[] {
  switch (field.type) {
    case 'enum':
      return ['equals', 'not_equals', 'in', 'not_in', 'is_null', 'is_not_null'];
    case 'string':
      return ['equals', 'not_equals', 'contains', 'is_null', 'is_not_null'];
    case 'number':
      return ['equals', 'not_equals', 'greater_than', 'less_than', 'between', 'is_null', 'is_not_null'];
    case 'date':
      return ['greater_than', 'less_than', 'between', 'is_null', 'is_not_null'];
  }
}

export type { MetricField, MetricModel, FieldValueType, Aggregation, MetricOperator };
