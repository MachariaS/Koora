// Importing a tab or file as a dataset (F3.2), shared by its own setup page and
// the workbook review (F4).

import {
  customKeyFor,
  datasetKeyFor,
  dimensionAcceptsType,
  DIMENSION_LABELS,
  sensitiveCategoryOf,
  type ColumnCleanup,
  type DatasetChoice,
  type DatasetDraft,
  type DatasetTarget,
  type Dimension,
  type prisma,
} from '@koora/db';

type Db = Pick<typeof prisma, 'dataset' | 'dimensionLink'>;

export const SOURCE_NAMES: Record<string, string> = { GOOGLE_SHEETS: 'Google Sheets', AIRTABLE: 'Airtable', REST_API: 'API', PUSH_API: 'push' };

export interface CheckedDataset {
  columns: DatasetTarget['columns'];
  dimensions: Map<Dimension, string>;
  /** The key of the time column. */
  timeKey: string | null;
  links: NonNullable<DatasetTarget['links']>;
}

/** Checks a dataset's setup against the columns that were read. Returns why it cannot be used, or what to save. */
export function checkDatasetChoice(meta: { columns?: string[]; datasetDraft?: DatasetDraft }, body: DatasetChoice): { error: string } | CheckedDataset {
  const fileColumns = new Set(meta.columns ?? []);
  const draftKeys = new Map((meta.datasetDraft?.columns ?? []).map((c) => [c.sourceField, c.key]));

  const chosen = body.columns.filter((c) => c.include);
  if (chosen.length === 0) return { error: 'Choose at least one column.' };
  const used = new Set<string>();
  const columns: DatasetTarget['columns'] = [];
  const dimensions = new Map<Dimension, string>();
  for (const c of chosen) {
    if (!fileColumns.has(c.sourceField)) return { error: `"${c.sourceField}" is not a column of this file.` };
    // Build principle 9: health, religion and biometric data are never imported.
    const sensitive = sensitiveCategoryOf(c.sourceField, c.label);
    if (sensitive) return { error: `"${c.sourceField}" looks like ${sensitive} data, which Koora does not store.` };
    let key = draftKeys.get(c.sourceField) ?? customKeyFor(c.sourceField);
    for (let n = 2; used.has(key); n += 1) key = `${key.slice(0, 44)}_${n}`;
    used.add(key);
    const cleanup: ColumnCleanup = {
      ...(c.cleanup?.blanks ? { blanks: true } : {}),
      ...(c.cleanup?.numbers && c.type === 'number' ? { numbers: true } : {}),
      ...(c.cleanup?.merge && (c.type === 'enum' || c.type === 'string') ? { merge: true } : {}),
    };
    columns.push({ sourceField: c.sourceField, key, label: c.label, type: c.type, ...(Object.keys(cleanup).length ? { cleanup } : {}) });
    // Shared dimensions (F3.3): one column per dimension, of a type that fits it.
    if (c.dimension) {
      const name = DIMENSION_LABELS[c.dimension].toLowerCase();
      if (!dimensionAcceptsType(c.dimension, c.type)) {
        return { error: c.dimension === 'month' ? `Only a Date column can be the month.` : `Only a Text or Choice column can be the ${name}.` };
      }
      if (dimensions.has(c.dimension)) return { error: `Choose one column as the ${name}.` };
      dimensions.set(c.dimension, key);
    }
  }

  const time = body.timeColumn ? columns.find((c) => c.sourceField === body.timeColumn) : undefined;
  if (body.timeColumn && time?.type !== 'date') {
    return { error: 'The time column must be one of the chosen columns, with type Date.' };
  }

  // Links (D3.4): only ones this file was matched on, and only for a new dataset.
  const links: NonNullable<DatasetTarget['links']> = [];
  for (const l of body.datasetId ? [] : (body.links ?? [])) {
    if (!meta.datasetDraft?.links?.some((d) => d.sourceField === l.sourceField && d.fieldKey === l.fieldKey)) {
      return { error: 'That link was not suggested for this file.' };
    }
    const column = columns.find((c) => c.sourceField === l.sourceField);
    if (column && column.type !== 'date') links.push({ key: column.key, fieldKey: l.fieldKey });
  }
  return { columns, dimensions, timeKey: time?.key ?? null, links };
}

/**
 * Creates the dataset, or finds the one rows are added to, with its shared
 * dimensions. Null when the organisation has no such dataset.
 */
export async function createDatasetTarget(
  db: Db,
  { organisationId, userId, body, checked }: { organisationId: string; userId: string; body: DatasetChoice; checked: CheckedDataset },
): Promise<{ dataset: { id: string; key: string; name: string }; target: DatasetTarget } | null> {
  const { columns, dimensions, timeKey, links } = checked;
  let dataset;
  if (body.datasetId) {
    // Rows are added to a dataset of this organisation only; its settings stay as they are.
    dataset = await db.dataset.findFirst({ where: { id: body.datasetId, organisationId } });
    if (!dataset) return null;
  } else {
    const base = datasetKeyFor(body.name);
    const taken = new Set(
      (await db.dataset.findMany({ where: { organisationId, key: { startsWith: base } }, select: { key: true } })).map((d) => d.key),
    );
    let key: string = base;
    for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 40)}_${n}`;
    dataset = await db.dataset.create({
      data: { organisationId, key, name: body.name, description: body.description || null, timeColumn: timeKey, grain: body.grain },
    });
  }

  if (dimensions.size > 0) {
    // On an existing dataset, a dimension it already has keeps its column.
    const prefix = `${dataset.key}.attr.`;
    const linked = new Set(
      (await db.dimensionLink.findMany({ where: { organisationId, fieldKey: { startsWith: prefix } }, select: { dimension: true } })).map(
        (l) => l.dimension,
      ),
    );
    const data = [...dimensions]
      .filter(([dimension]) => !linked.has(dimension))
      .map(([dimension, key]) => ({ organisationId, dimension, fieldKey: `${prefix}${key}` }));
    if (data.length) await db.dimensionLink.createMany({ data, skipDuplicates: true });
  }

  return {
    dataset,
    target: {
      datasetId: dataset.id,
      columns,
      ...(body.rowCleanup ? { rowCleanup: body.rowCleanup } : {}),
      ...(links.length ? { links, confirmedByUserId: userId } : {}),
    },
  };
}
