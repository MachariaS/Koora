// Which fields a dashboard can be filtered by, and what to call them, read on
// the server with the reader's own access.

import {
  accessForRole,
  fieldsForFilters,
  filterFieldOptions,
  getMetricFields,
  type FieldFilter,
  type FilterFieldOption,
  type MetricAccess,
} from '@koora/analytics';

export interface FilterField extends FilterFieldOption {
  /** Left out of shared copies, which are read with Member access. */
  restricted?: true;
}

/** The fields "Add filter" offers this reader. */
export async function filterFieldsFor(organisationId: string, role: Parameters<typeof accessForRole>[0]): Promise<FilterField[]> {
  const fields = await getMetricFields(organisationId);
  return filterFieldOptions(fields, accessForRole(role)).map((f) => (fields[f.key]?.restricted ? { ...f, restricted: true } : f));
}

/** Names for the filters in use. One this reader may not see is left out, and so is never named. */
export async function filterLabels(
  organisationId: string,
  filters: FieldFilter[] | undefined,
  access: MetricAccess,
): Promise<Record<string, string>> {
  if (!filters?.length) return {};
  const fields = await fieldsForFilters(organisationId, filters);
  return Object.fromEntries(filterFieldOptions(fields, access).map((f) => [f.key, f.label]));
}
