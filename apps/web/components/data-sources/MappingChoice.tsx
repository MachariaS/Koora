'use client';

// One column's mapping choice, shared by the import mapping page and the
// connector mapping modal: a core field, skip, or keep as a custom field (F3.1).

export const CORE_FIELD_OPTIONS = [
  'fullName',
  'email',
  'department',
  'jobTitle',
  'level',
  'employmentType',
  'status',
  'startDate',
  'endDate',
  'location',
  'externalId',
  'managerId',
] as const;

const CUSTOM = '__custom__';
const CUSTOM_PREFIX = 'custom:';
const CUSTOM_TYPES = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'enum', label: 'Category' },
] as const;

export interface MappableColumn {
  id: string;
  sourceField: string;
  canonicalField: string;
  confidence: number;
  customLabel?: string | null;
  customType?: string | null;
  sensitiveCategory?: string | null;
}

export interface MappingChoice {
  /** A core field, '' to skip, or "custom:<key>". */
  field: string;
  label: string;
  type: string;
}

function keyFor(sourceField: string): string {
  const slug = sourceField
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!slug) return 'field';
  return /^[0-9]/.test(slug) ? `f_${slug}`.slice(0, 48) : slug;
}

function labelFor(sourceField: string): string {
  const words = sourceField.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 80);
}

export function initialChoice(col: MappableColumn): MappingChoice {
  const label = col.customLabel ?? labelFor(col.sourceField);
  const type = col.customType ?? 'string';
  if (col.sensitiveCategory) return { field: '', label, type };
  if (col.canonicalField.startsWith(CUSTOM_PREFIX)) return { field: col.canonicalField, label, type };
  const field = col.confidence >= 0.7 && col.canonicalField ? col.canonicalField : '';
  return { field, label, type };
}

export function choicesPayload(columns: MappableColumn[], choices: Record<string, MappingChoice>) {
  return columns.map((col) => {
    const choice = choices[col.id] ?? initialChoice(col);
    const field = col.sensitiveCategory ? '' : choice.field;
    if (field.startsWith(CUSTOM_PREFIX)) {
      return {
        fieldMappingId: col.id,
        canonicalField: field,
        customLabel: choice.label.trim() || labelFor(col.sourceField),
        customType: choice.type,
      };
    }
    return { fieldMappingId: col.id, canonicalField: field || null };
  });
}

interface Props {
  column: MappableColumn;
  choice: MappingChoice;
  onChange: (choice: MappingChoice) => void;
  dark?: boolean;
}

export function MappingChoiceCell({ column, choice, onChange, dark = false }: Props) {
  const input = dark
    ? 'rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-sm text-white focus:border-teal-500 focus:outline-none'
    : 'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500';

  if (column.sensitiveCategory) {
    return (
      <p className={dark ? 'text-xs text-amber-400' : 'text-xs text-amber-700'}>
        Not imported: this looks like {column.sensitiveCategory} data, which Koora does not hold.
      </p>
    );
  }

  const isCustom = choice.field.startsWith(CUSTOM_PREFIX);
  const selectValue = isCustom ? CUSTOM : choice.field;

  return (
    <div className="space-y-2">
      <select
        value={selectValue}
        onChange={(e) => {
          const value = e.target.value;
          if (value === CUSTOM) {
            const field = column.canonicalField.startsWith(CUSTOM_PREFIX)
              ? column.canonicalField
              : `${CUSTOM_PREFIX}${keyFor(column.sourceField)}`;
            onChange({ ...choice, field });
          } else {
            onChange({ ...choice, field: value });
          }
        }}
        className={`w-full ${input}`}
      >
        <option value="">— Skip this column —</option>
        <option value={CUSTOM}>Keep as custom field</option>
        {CORE_FIELD_OPTIONS.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
      {isCustom && (
        <div className="flex gap-2">
          <input
            aria-label={`Custom field name for ${column.sourceField}`}
            value={choice.label}
            maxLength={80}
            onChange={(e) => onChange({ ...choice, label: e.target.value })}
            className={`min-w-0 flex-1 ${input}`}
          />
          <select
            aria-label={`Custom field type for ${column.sourceField}`}
            value={choice.type}
            onChange={(e) => onChange({ ...choice, type: e.target.value })}
            className={input}
          >
            {CUSTOM_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
