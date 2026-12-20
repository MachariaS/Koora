// Saving a user's column mapping choices (import and connector mapping screens).
//
// A choice is a core field, "" to skip, or "custom:<key>" to keep the column
// as a custom field (F3.1). Columns that look like health, religion or
// biometric data can only be skipped (build principle 9).

import { prisma, customKeyOf, isCustomMapping, sensitiveCategoryOf } from '@koora/db';
import type { z } from 'zod';
import type { confirmMappingsSchema } from './validation';

export const CORE_FIELDS = [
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

type Choice = z.infer<typeof confirmMappingsSchema>['mappings'][number];

export class MappingError extends Error {}

/**
 * Checks every choice and saves it. Choices for mappings outside the data
 * source are ignored, so one organisation can never touch another's mappings.
 * Throws MappingError, saving nothing, when any choice is not allowed.
 */
export async function saveMappingChoices(dataSourceId: string, choices: Choice[]): Promise<number> {
  const owned = await prisma.fieldMapping.findMany({
    where: { dataSourceId, id: { in: choices.map((c) => c.fieldMappingId) } },
  });
  const byId = new Map(owned.map((m) => [m.id, m]));
  const usedKeys = new Map<string, string>();

  const updates = choices.flatMap((choice) => {
    const mapping = byId.get(choice.fieldMappingId);
    if (!mapping) return [];
    const canonicalField = choice.canonicalField ?? '';

    if (canonicalField && !isCustomMapping(canonicalField) && !(CORE_FIELDS as readonly string[]).includes(canonicalField)) {
      throw new MappingError(`"${mapping.sourceField}" cannot be mapped to unknown field "${canonicalField}".`);
    }

    const customLabel = choice.customLabel?.trim() || mapping.customLabel;
    const sensitive = mapping.sensitiveCategory ?? sensitiveCategoryOf(mapping.sourceField, isCustomMapping(canonicalField) ? customLabel : null);
    if (canonicalField && sensitive) {
      throw new MappingError(`"${mapping.sourceField}" looks like ${sensitive} data, which Koora does not hold. Skip this column.`);
    }

    if (isCustomMapping(canonicalField)) {
      const key = customKeyOf(canonicalField);
      if (!key) throw new MappingError(`"${mapping.sourceField}" has an invalid custom field key.`);
      const other = usedKeys.get(key);
      if (other) throw new MappingError(`"${mapping.sourceField}" and "${other}" would both be stored as custom field "${key}".`);
      usedKeys.set(key, mapping.sourceField);
    }

    return [
      prisma.fieldMapping.update({
        where: { id: mapping.id },
        data: {
          canonicalField,
          confirmedByUser: true,
          ...(isCustomMapping(canonicalField)
            ? { customLabel: customLabel ?? null, ...(choice.customType ? { customType: choice.customType } : {}) }
            : {}),
        },
      }),
    ];
  });

  // Every row without a name is refused, so a mapping without one can never import anything.
  const named = choices.some((c) => c.canonicalField === 'fullName' && byId.has(c.fieldMappingId));
  if (!named && (await prisma.fieldMapping.count({ where: { dataSourceId, canonicalField: 'fullName', id: { notIn: [...byId.keys()] } } })) === 0) {
    throw new MappingError('Map a column to Full name, which every person needs. If these rows are not people, read them as other data (a dataset) instead.');
  }

  await prisma.$transaction(updates);
  return updates.length;
}

/** A source's mapping as it stands, in the shape `saveMappingChoices` takes, so a change can be undone (F3.5). */
export async function currentChoices(dataSourceId: string): Promise<Choice[]> {
  const mappings = await prisma.fieldMapping.findMany({ where: { dataSourceId }, orderBy: { sourceField: 'asc' } });
  return mappings.map((m) => ({
    fieldMappingId: m.id,
    canonicalField: m.canonicalField,
    ...(isCustomMapping(m.canonicalField) && m.customLabel ? { customLabel: m.customLabel } : {}),
    ...(isCustomMapping(m.canonicalField) && m.customType && ['string', 'number', 'date', 'enum'].includes(m.customType)
      ? { customType: m.customType as 'string' | 'number' | 'date' | 'enum' }
      : {}),
  }));
}
