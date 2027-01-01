// Column → field suggestions for a new or refreshed data source.
//
// 1. Columns that look like health, religion or biometric data are blocked:
//    they are never sent to the AI and cannot be imported (build principle 9).
// 2. String matching against the core fields.
// 3. The AI looks at the unclear columns.
// 4. A column with no confident core match is proposed as a custom field
//    ("custom:<key>") with a label and type, so nothing is dropped (F3.1).

import {
  CUSTOM_PREFIX,
  customKeyFor,
  customLabelFor,
  inferCustomType,
  isCustomFieldType,
  prisma,
  sensitiveCategoryOf,
  SENSITIVE_CATEGORIES,
  type SensitiveCategory,
} from '@koora/db';
import { suggestColumnMappings } from './ai/columnMapper.js';
import { CANONICAL_FIELDS, suggestCanonical } from './columnSuggestion.js';

export interface ColumnSuggestion {
  sourceField: string;
  canonicalField: string;
  confidence: number;
  aiSuggested: boolean;
  customLabel: string | null;
  customType: string | null;
  sensitiveCategory: SensitiveCategory | null;
}

/** Below this, a core match is only a hint and the column is kept as a custom field. */
export const CONFIDENT = 0.7;

const CORE = new Set<string>(CANONICAL_FIELDS);

export async function suggestFieldMappings(params: {
  columns: string[];
  sampleRows: Array<Record<string, unknown>>;
  organisationId: string;
  /** False keeps to the rules, where the mapping is only a fallback (F4). */
  useAi?: boolean;
}): Promise<{ suggestions: ColumnSuggestion[]; aiColumns: number }> {
  const { columns, sampleRows, organisationId, useAi = true } = params;
  const samplesOf = (col: string) =>
    sampleRows
      .map((r) => r[col])
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v));

  const results = columns.map((sourceField) => {
    const sensitive = sensitiveCategoryOf(sourceField);
    if (sensitive) {
      return { sourceField, field: null as string | null, confidence: 1, aiSuggested: false, label: null as string | null, type: null as string | null, sensitive };
    }
    const { field, confidence } = suggestCanonical(sourceField);
    return { sourceField, field, confidence, aiSuggested: false, label: null as string | null, type: null as string | null, sensitive: null as SensitiveCategory | null };
  });

  const unclear = useAi ? results.filter((c) => !c.sensitive && c.confidence < CONFIDENT) : [];
  if (unclear.length > 0) {
    const ai = await suggestColumnMappings({
      organisationId,
      sourceColumns: unclear.map((c) => ({ name: c.sourceField, sampleValues: samplesOf(c.sourceField).slice(0, 3) })),
    });
    for (const s of ai) {
      const col = results.find((c) => c.sourceField === s.sourceField);
      if (!col || col.sensitive) continue;
      if (s.sensitive && (SENSITIVE_CATEGORIES as string[]).includes(s.sensitive)) {
        col.sensitive = s.sensitive as SensitiveCategory;
        col.field = null;
        col.confidence = 1;
        col.aiSuggested = true;
        continue;
      }
      const core = s.canonicalField && CORE.has(s.canonicalField) ? s.canonicalField : null;
      if (core && s.confidence > col.confidence) {
        col.field = core;
        col.confidence = s.confidence;
        col.aiSuggested = true;
      }
      // The model may still name a field outside the core list (say "salary"):
      // that becomes the custom field's label.
      const label = s.customLabel ?? (s.canonicalField && !CORE.has(s.canonicalField) ? customLabelFor(s.canonicalField) : null);
      if (label) {
        col.label = label;
        col.aiSuggested = col.aiSuggested || !core;
      }
      if (isCustomFieldType(s.customType)) col.type = s.customType;
    }
  }

  const suggestions = results.map((c): ColumnSuggestion => {
    if (c.sensitive) {
      // A label made from the name a sensitive column carries no data, but it
      // also has no use: the column can only be skipped.
      return { sourceField: c.sourceField, canonicalField: '', confidence: 1, aiSuggested: c.aiSuggested, customLabel: null, customType: null, sensitiveCategory: c.sensitive };
    }
    const customLabel = c.label ?? customLabelFor(c.sourceField);
    const customType = c.type ?? inferCustomType(samplesOf(c.sourceField));
    if (c.field && c.confidence >= CONFIDENT) {
      return { sourceField: c.sourceField, canonicalField: c.field, confidence: c.confidence, aiSuggested: c.aiSuggested, customLabel: null, customType: null, sensitiveCategory: null };
    }
    // A label the AI proposed that turns out to be sensitive is blocked too.
    const late = sensitiveCategoryOf(customLabel);
    if (late) {
      return { sourceField: c.sourceField, canonicalField: '', confidence: 1, aiSuggested: c.aiSuggested, customLabel: null, customType: null, sensitiveCategory: late };
    }
    return {
      sourceField: c.sourceField,
      // A weak core match is not trusted: the column is kept as a custom
      // field, and the user can still pick a core field on the mapping screen.
      canonicalField: `${CUSTOM_PREFIX}${customKeyFor(customLabel)}`,
      confidence: c.confidence,
      aiSuggested: c.aiSuggested,
      customLabel,
      customType,
      sensitiveCategory: null,
    };
  });

  dedupeKeys(suggestions);
  return { suggestions, aiColumns: unclear.length };
}

/** Two columns that slug to the same key get _2, _3… */
function dedupeKeys(suggestions: ColumnSuggestion[]): void {
  const seen = new Set<string>();
  for (const s of suggestions) {
    if (!s.canonicalField.startsWith(CUSTOM_PREFIX)) continue;
    const base = s.canonicalField.slice(CUSTOM_PREFIX.length);
    let key = base;
    for (let n = 2; seen.has(key); n += 1) key = `${base.slice(0, 44)}_${n}`;
    seen.add(key);
    s.canonicalField = `${CUSTOM_PREFIX}${key}`;
  }
}

/** Saves suggestions, leaving any mapping the user already confirmed alone. */
export async function saveFieldMappings(dataSourceId: string, suggestions: ColumnSuggestion[]): Promise<void> {
  for (const s of suggestions) {
    const existing = await prisma.fieldMapping.findUnique({
      where: { dataSourceId_sourceField: { dataSourceId, sourceField: s.sourceField } },
      select: { confirmedByUser: true },
    });
    if (existing?.confirmedByUser) continue;

    const data = {
      canonicalField: s.canonicalField,
      confidence: s.confidence,
      confirmedByUser: false,
      aiSuggested: s.aiSuggested,
      customLabel: s.customLabel,
      customType: s.customType,
      sensitiveCategory: s.sensitiveCategory,
    };
    await prisma.fieldMapping.upsert({
      where: { dataSourceId_sourceField: { dataSourceId, sourceField: s.sourceField } },
      create: { dataSourceId, sourceField: s.sourceField, ...data },
      update: data,
    });
  }
}
