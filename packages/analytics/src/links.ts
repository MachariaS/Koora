// ── Fields from linked datasets (D1.4) ───────────────────────────────────────
// A link matches a field of one dataset (the "many" side) with a field of
// another whose values are unique (the "one" side). Each many-side record then
// has the other record's fields, and each one-side record a count of its rows.
// Nothing is ever multiplied: a value that fits two records matches neither.

import {
  ATTRIBUTE_ROW_LIMIT,
  delegateFor,
  modelLabelFor,
  modelOfFieldKey,
  readValue,
  scopeWhere,
  type CoreModel,
  type FieldValueType,
  type MetricField,
  type MetricFieldRegistry,
  type MetricModel,
  type Row,
} from './metrics';

export interface DatasetLinkLike {
  id: string;
  fromField: string;
  toField: string;
}

/** A stored field two datasets can be matched on. */
export interface JoinField {
  key: string;
  label: string;
  model: MetricModel;
  type: FieldValueType;
  column: string | null;
  attribute?: string;
  restricted?: boolean;
}

export interface RelatedField {
  linkId: string;
  /** The linked dataset's name, and the field's own name within it. */
  dataset: string;
  name: string;
  /** The field on this record's side of the link, and the one it is matched with. */
  own: JoinField;
  other: JoinField;
  /** Counts the linked rows, instead of reading a field of the one linked record. */
  counts: boolean;
  /** The linked dataset's fields needed to work the value out. */
  reads: string[];
  read: (row: Row) => unknown;
}

/** Columns that identify a record. They can match datasets, but are never shown in a card. */
const IDENTIFIERS: Record<CoreModel, Array<[column: string, label: string]>> = {
  employee: [['email', 'Email'], ['externalId', 'Employee ID'], ['fullName', 'Full name']],
  pipelineRole: [['externalId', 'Role ID'], ['title', 'Role title']],
  application: [['externalId', 'Application ID'], ['candidateEmail', 'Candidate email'], ['candidateExternalId', 'Candidate ID']],
  offer: [],
};

/** The fields a dataset can be matched on: its identifiers, and its stored text and number fields. */
export function joinFields(model: MetricModel, fields: MetricFieldRegistry): JoinField[] {
  const ids = (IDENTIFIERS[model as CoreModel] ?? []).map(
    ([column, label]): JoinField => ({ key: `${model}.${column}`, label, model, type: 'string', column }),
  );
  const stored = Object.entries(fields)
    .filter(([, f]) => f.model === model && !f.calc && !f.related && (f.column || f.attribute) && f.type !== 'date')
    .map(
      ([key, f]): JoinField => ({
        key,
        label: f.label,
        model,
        type: f.type,
        column: f.column,
        ...(f.attribute ? { attribute: f.attribute } : {}),
        ...(f.restricted ? { restricted: true } : {}),
      }),
    );
  return [...ids, ...stored];
}

export function joinFieldFor(key: string, fields: MetricFieldRegistry): JoinField | null {
  const model = modelOfFieldKey(key);
  return (model && joinFields(model, fields).find((f) => f.key === key)) || null;
}

/** A record's value as it is matched: ignoring case and spacing, and 101 the same as "101". */
export function joinValue(row: Row, field: JoinField): string | null {
  const v = readValue(row, field as unknown as MetricField);
  if (v == null) return null;
  return String(v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() || null;
}

const linkedSlot = (r: Pick<RelatedField, 'linkId' | 'counts'>) => `${r.linkId}:${r.counts ? 'count' : 'record'}`;

/** The fields each link adds. A link whose field or dataset has gone adds none. */
export function relatedFields(links: DatasetLinkLike[], fields: MetricFieldRegistry): MetricFieldRegistry {
  const out: MetricFieldRegistry = {};
  const ends = links.flatMap((link) => {
    const from = joinFieldFor(link.fromField, fields);
    const to = joinFieldFor(link.toField, fields);
    return from && to ? [{ id: link.id, from, to }] : [];
  });
  for (const { id, from, to } of ends) {
    const alike = ends.filter((l) => l.from.model === from.model && l.to.model === to.model).length > 1 || from.model === to.model;
    const via = alike ? ` via ${from.label}` : '';
    const oneSide = modelLabelFor(to.model, fields);
    const manySide = modelLabelFor(from.model, fields);
    const base = (own: JoinField, modelLabel: string | undefined) => ({
      model: own.model,
      ...(modelLabel ? { modelLabel } : {}),
      column: null,
      filterable: true,
    });
    const labelOf = (model: MetricModel) => fields[`${model}.count`]?.modelLabel;
    const keysRestricted = Boolean(from.restricted || to.restricted);

    for (const [key, target] of Object.entries(fields)) {
      if (target.model !== to.model || target.related || !(target.column || target.attribute || target.calc)) continue;
      const related: RelatedField = {
        linkId: id,
        dataset: `${oneSide}${via}`,
        name: target.label,
        own: from,
        other: to,
        counts: false,
        reads: target.calc ? target.calc.reads : [key],
        read: (row) => {
          const linked = row[linkedSlot({ linkId: id, counts: false })] as Row | undefined;
          return linked ? readValue(linked, target) : null;
        },
      };
      out[`${from.model}.rel.${id}.${key}`] = {
        ...base(from, labelOf(from.model)),
        label: `${target.label} (${oneSide}${via})`,
        type: target.type,
        aggregations: target.aggregations,
        groupable: target.type === 'string' || target.type === 'enum',
        ...(target.enumValues ? { enumValues: target.enumValues } : {}),
        ...(target.format ? { format: target.format } : {}),
        ...(target.restricted || keysRestricted ? { restricted: true } : {}),
        ...(target.personal ? { personal: target.personal } : {}),
        ...(target.unit ? { unit: target.unit.map((k) => `${from.model}.rel.${id}.${k}`) } : {}),
        ...(target.periods ? { periods: true } : {}),
        related,
      };
    }

    out[`${to.model}.rel.${id}.count`] = {
      ...base(to, labelOf(to.model)),
      label: `Number of ${manySide}${via}`,
      type: 'number',
      aggregations: ['sum', 'average', 'min', 'max'],
      groupable: false,
      format: 'number',
      ...(keysRestricted ? { restricted: true } : {}),
      related: {
        linkId: id,
        dataset: `${manySide}${via}`,
        name: 'Number of rows',
        own: to,
        other: from,
        counts: true,
        reads: [],
        read: (row) => row[linkedSlot({ linkId: id, counts: true })] ?? null,
      },
    };
  }
  return out;
}

/** Up to `take` of an organisation's records of one dataset, with only what is asked for. */
export async function readJoinRows(
  organisationId: string,
  model: MetricModel,
  wanted: Array<Pick<MetricField, 'column' | 'attribute'>>,
  take: number,
): Promise<Row[]> {
  const select: Record<string, true> = { id: true };
  for (const f of wanted) select[f.column ?? 'attributes'] = true;
  return delegateFor(model).findMany({ where: scopeWhere(organisationId, model), select, take });
}

/** Every record of a dataset, or null when there are too many to hold. */
export async function loadJoinRows(
  organisationId: string,
  model: MetricModel,
  wanted: Array<Pick<MetricField, 'column' | 'attribute'>>,
): Promise<Row[] | null> {
  const rows = await readJoinRows(organisationId, model, wanted, ATTRIBUTE_ROW_LIMIT + 1);
  return rows.length > ATTRIBUTE_ROW_LIMIT ? null : rows;
}

/** Records by their value, keeping only values that belong to exactly one of them. */
export function uniqueByValue(rows: Row[], field: JoinField): { byValue: Map<string, Row>; repeated: Set<string> } {
  const byValue = new Map<string, Row>();
  const repeated = new Set<string>();
  for (const row of rows) {
    const value = joinValue(row, field);
    if (value === null || repeated.has(value)) continue;
    if (byValue.delete(value)) repeated.add(value);
    else byValue.set(value, row);
  }
  return { byValue, repeated };
}

/**
 * Puts each linked record, or count of linked rows, on the rows about to be
 * measured. Returns why it cannot, if it cannot.
 */
export async function attachRelated(
  organisationId: string,
  rows: Row[],
  used: MetricField[],
  fields: MetricFieldRegistry,
): Promise<string | null> {
  const slots = new Map<string, { related: RelatedField; reads: Set<string> }>();
  for (const { related } of used) {
    if (!related) continue;
    const slot = slots.get(linkedSlot(related)) ?? { related, reads: new Set<string>() };
    for (const key of related.reads) slot.reads.add(key);
    slots.set(linkedSlot(related), slot);
  }
  for (const [name, { related, reads }] of slots) {
    const { own, other } = related;
    const linked = await loadJoinRows(organisationId, other.model, [other, ...[...reads].map((key) => fields[key]!)]);
    // Two records sharing a value would both claim its rows, so every record is checked, not only the ones measured.
    const owners = related.counts ? await loadJoinRows(organisationId, own.model, [own]) : [];
    if (!linked || !owners) {
      return `This metric reads a linked dataset with more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString()} rows.`;
    }
    if (related.counts) {
      const counts = new Map<string, number>();
      for (const row of linked) {
        const value = joinValue(row, other);
        if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      const { byValue } = uniqueByValue(owners, own);
      for (const row of rows) {
        const value = joinValue(row, own);
        row[name] = value !== null && byValue.has(value) ? (counts.get(value) ?? 0) : null;
      }
    } else {
      const { byValue } = uniqueByValue(linked, other);
      for (const row of rows) {
        const value = joinValue(row, own);
        if (value !== null) row[name] = byValue.get(value);
      }
    }
  }
  return null;
}
