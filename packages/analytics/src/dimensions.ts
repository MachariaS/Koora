import { prisma, DIMENSIONS, DIMENSION_LABELS, dimensionAcceptsType, dimensionValueKey, type Dimension } from '@koora/db';
import { METRIC_FIELDS, dimensionFieldFor, getCustomMetricFields, modelLabelFor, type MetricFieldRegistry, type MetricModel } from './metrics';

// ── Shared dimensions (F3.3) ─────────────────────────────────────────────────
// An organisation says which column of each dataset is its department,
// location, month, employee or manager, and which spellings mean the same
// value. Metrics then break down, and ratios join, across datasets by those
// dimensions. Every read and write is scoped to one organisation.

export class DimensionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface DimensionFieldRef {
  fieldKey: string;
  label: string;
  dataset: string;
}

export interface DimensionSettings {
  key: Dimension;
  label: string;
  /** Built-in fields that always carry the dimension. */
  builtin: DimensionFieldRef[];
  links: Array<DimensionFieldRef & { id: string }>;
  /** Fields that could be linked: the right type, on a dataset with no field for it yet. */
  eligible: DimensionFieldRef[];
  aliases: Array<{ id: string; alias: string; canonical: string }>;
}

function ref(fieldKey: string, fields: MetricFieldRegistry): DimensionFieldRef {
  const f = fields[fieldKey]!;
  return { fieldKey, label: f.label, dataset: modelLabelFor(f.model, fields) };
}

/** The field that already carries a dimension. One taken from each person's own record (F5) gives way to a column of the dataset. */
function carrierOf(model: MetricModel, dimension: Dimension, fields: MetricFieldRegistry): string | null {
  const key = dimensionFieldFor(model, dimension, fields);
  return key && !fields[key]!.related ? key : null;
}

/** Whether a field could carry a dimension, ignoring what is already linked. */
function linkable(fieldKey: string, dimension: Dimension, fields: MetricFieldRegistry): boolean {
  const f = fields[fieldKey];
  return Boolean(f && !f.calc && !f.related && f.groupable && !f.restricted && !METRIC_FIELDS[fieldKey] && dimensionAcceptsType(dimension, f.type));
}

export async function getDimensionSettings(organisationId: string): Promise<DimensionSettings[]> {
  const [custom, links, aliases] = await Promise.all([
    getCustomMetricFields(organisationId),
    prisma.dimensionLink.findMany({ where: { organisationId }, orderBy: { createdAt: 'asc' } }),
    prisma.dimensionAlias.findMany({ where: { organisationId }, orderBy: [{ canonical: 'asc' }, { alias: 'asc' }] }),
  ]);
  const fields = { ...METRIC_FIELDS, ...custom };
  const linkedKeys = new Set(links.map((l) => l.fieldKey));

  return DIMENSIONS.map((key) => ({
    key,
    label: DIMENSION_LABELS[key],
    builtin: Object.entries(METRIC_FIELDS)
      .filter(([, f]) => f.dimension === key)
      .map(([k]) => ref(k, fields)),
    // A link whose field was deleted, or that lost to an earlier one, is not shown.
    links: links
      .filter((l) => l.dimension === key && fields[l.fieldKey]?.dimension === key)
      .map((l) => ({ id: l.id, ...ref(l.fieldKey, fields) })),
    eligible: Object.keys(custom)
      .filter((k) => !linkedKeys.has(k) && linkable(k, key, fields) && !carrierOf(fields[k]!.model, key, fields))
      .map((k) => ref(k, fields)),
    aliases: aliases.filter((a) => a.dimension === key).map((a) => ({ id: a.id, alias: a.alias, canonical: a.canonical })),
  }));
}

/** Links a custom or dataset field to a dimension. One field per dataset and dimension. */
export async function linkDimensionField(organisationId: string, dimension: Dimension, fieldKey: string) {
  const fields = { ...METRIC_FIELDS, ...(await getCustomMetricFields(organisationId)) };
  const field = fields[fieldKey];
  if (!field) throw new DimensionError('That field does not exist.', 404);
  if (!linkable(fieldKey, dimension, fields)) {
    throw new DimensionError(
      dimension === 'month'
        ? 'Only a date field can be the month.'
        : `Only a text or choice field can be the ${DIMENSION_LABELS[dimension].toLowerCase()}.`,
    );
  }
  const existing = await prisma.dimensionLink.findUnique({ where: { organisationId_fieldKey: { organisationId, fieldKey } } });
  if (existing) throw new DimensionError(`${field.label} is already linked to a shared dimension.`, 409);
  const other = carrierOf(field.model, dimension, fields);
  if (other) {
    throw new DimensionError(
      `${modelLabelFor(field.model, fields)} already has a ${DIMENSION_LABELS[dimension].toLowerCase()} field: ${fields[other]!.label}.`,
      409,
    );
  }
  return prisma.dimensionLink.create({ data: { organisationId, dimension, fieldKey } });
}

/** Removes a link and returns it, so the caller can offer to put it back. */
export async function unlinkDimensionField(organisationId: string, id: string) {
  const link = await prisma.dimensionLink.findFirst({ where: { id, organisationId } });
  if (!link) throw new DimensionError('Link not found.', 404);
  await prisma.dimensionLink.deleteMany({ where: { id, organisationId } });
  return link;
}

/** Says that one spelling of a value means another, e.g. "Kiambu Rd" is "Kiambu Road". */
export async function addDimensionAlias(organisationId: string, dimension: Dimension, alias: string, canonical: string) {
  const aliasKey = dimensionValueKey(alias);
  const canonicalValue = canonical.trim();
  if (!aliasKey || !dimensionValueKey(canonicalValue)) throw new DimensionError('Both values need letters or numbers.');
  if (aliasKey === dimensionValueKey(canonicalValue)) {
    throw new DimensionError('These already match: values are compared ignoring case, accents and punctuation.');
  }
  // No chains: the target must not itself be an alias, and this value must not be a target.
  const [chained, isTarget, existing] = await Promise.all([
    prisma.dimensionAlias.findUnique({
      where: { organisationId_dimension_aliasKey: { organisationId, dimension, aliasKey: dimensionValueKey(canonicalValue) } },
    }),
    prisma.dimensionAlias.findMany({ where: { organisationId, dimension }, select: { canonical: true } }),
    prisma.dimensionAlias.findUnique({ where: { organisationId_dimension_aliasKey: { organisationId, dimension, aliasKey } } }),
  ]);
  if (existing) throw new DimensionError(`"${alias.trim()}" already means "${existing.canonical}".`, 409);
  if (chained) throw new DimensionError(`"${canonicalValue}" is itself an alias of "${chained.canonical}"; use that instead.`);
  if (isTarget.some((a) => dimensionValueKey(a.canonical) === aliasKey)) {
    throw new DimensionError(`Other values already mean "${alias.trim()}"; remove those first.`, 409);
  }
  return prisma.dimensionAlias.create({
    data: { organisationId, dimension, alias: alias.trim(), aliasKey, canonical: canonicalValue },
  });
}

export async function removeDimensionAlias(organisationId: string, id: string) {
  const alias = await prisma.dimensionAlias.findFirst({ where: { id, organisationId } });
  if (!alias) throw new DimensionError('Alias not found.', 404);
  await prisma.dimensionAlias.deleteMany({ where: { id, organisationId } });
  return alias;
}
