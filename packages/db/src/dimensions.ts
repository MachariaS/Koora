// Shared dimensions (F3.3): the few things datasets have in common, so two
// datasets can be broken down together. A field is linked to a dimension
// (a dataset's "Clinic" column is the organisation's location), and other
// spellings of a value are matched through an alias table.

export const DIMENSIONS = ['department', 'location', 'month', 'employee', 'manager'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const DIMENSION_LABELS: Record<Dimension, string> = {
  department: 'Department',
  location: 'Location',
  month: 'Month',
  employee: 'Employee ID',
  manager: 'Manager',
};

export function isDimension(v: unknown): v is Dimension {
  return typeof v === 'string' && (DIMENSIONS as readonly string[]).includes(v);
}

/** Month links a date field; the others link text or category fields. */
export function dimensionAcceptsType(dimension: Dimension, type: string): boolean {
  return dimension === 'month' ? type === 'date' : type === 'string' || type === 'enum';
}

/**
 * The form of a value used for matching: lower case, accents, punctuation and
 * extra spaces removed. "Kiambu  Rd." and "kiambu rd" match; "Kiambu Road"
 * needs an alias.
 */
export function dimensionValueKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const NAME_RULES: Array<[Dimension, RegExp]> = [
  ['manager', /\b(manager|supervisor|line manager|reports to)\b/i],
  ['employee', /\b(employee|staff|worker)[ _-]?(id|no|number|code)\b|^emp[ _-]?(id|no)$/i],
  ['department', /\b(department|dept|division|team|function|unit)\b/i],
  ['location', /\b(location|clinic|branch|site|office|region|county|city|facility|store|outlet|country)\b/i],
  ['month', /\b(month|period|date)\b/i],
];

/** A dimension a column most likely carries, judged by its name and type. Pure. */
export function suggestDimension(columnName: string, type: string): Dimension | null {
  const name = columnName.replace(/[_-]+/g, ' ');
  for (const [dimension, pattern] of NAME_RULES) {
    if (pattern.test(name) && dimensionAcceptsType(dimension, type)) return dimension;
  }
  return null;
}
