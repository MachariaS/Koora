import type { CalculatedFieldView, FieldValueType, FormulaPreview } from '@koora/analytics';

export interface FormulaDataset {
  entity: string;
  label: string;
  fields: Array<{ key: string; label: string; type: FieldValueType }>;
}

export interface CalculatedFieldsData {
  calculated: CalculatedFieldView[];
  datasets: FormulaDataset[];
  functions: Array<{ name: string; use: string; does: string }>;
}

export type { CalculatedFieldView, FormulaPreview };

export async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data as T;
}
