// Saying what a dataset holds (F5). Koora offers its guess; an Owner or Admin
// checks which column is which, and from then on that is what every card and
// the AI go by. Confirming a pay dataset also closes its amounts to Members,
// and joins the people in it to the employee list when nothing does yet.

import {
  OTHER_PURPOSE,
  PURPOSE_ROLES,
  prisma,
  purposeOf,
  restrictPay,
  usualChoices,
  type ColumnContents,
  type DatasetPurpose,
  type DatasetRoles,
  type PurposeColumn,
} from '@koora/db';
import { DatasetLinkError, checkDatasetLink, createDatasetLink, type LinkCheck } from './relationships';

export class PurposeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export interface DatasetPurposeView {
  id: string;
  key: string;
  name: string;
  rows: number;
  /** What it holds, as confirmed or as Koora reads its columns. Null when Koora cannot tell. */
  purpose: DatasetPurpose | null;
  confirmed: boolean;
  /** Someone said it is none of these. */
  setAside: boolean;
}

export interface PurposeSetup extends DatasetPurposeView, ColumnContents {
  columns: PurposeColumn[];
  roles: DatasetRoles;
}

async function load(organisationId: string, ids?: readonly string[]) {
  const where = { organisationId, ...(ids ? { id: { in: [...ids] } } : {}) };
  const datasets = await prisma.dataset.findMany({ where, orderBy: { createdAt: 'asc' } });
  const [defs, counts] = await Promise.all([
    prisma.fieldDefinition.findMany({
      where: { organisationId, entity: { in: datasets.map((d) => d.key) } },
      select: { entity: true, key: true, label: true, type: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.datasetRow.groupBy({ by: ['datasetId'], where: { organisationId, datasetId: { in: datasets.map((d) => d.id) } }, _count: true }),
  ]);
  const rows = new Map(counts.map((c) => [c.datasetId, c._count]));
  return datasets.map((dataset) => {
    const columns: PurposeColumn[] = defs.filter((d) => d.entity === dataset.key).map(({ key, label, type }) => ({ key, label, type }));
    const about = purposeOf(dataset, columns);
    const view: DatasetPurposeView = {
      id: dataset.id,
      key: dataset.key,
      name: dataset.name,
      rows: rows.get(dataset.id) ?? 0,
      purpose: about?.purpose ?? null,
      confirmed: about?.confirmed ?? false,
      setAside: dataset.purpose === OTHER_PURPOSE,
    };
    return { dataset, columns, about, view };
  });
}

/** What each dataset with rows holds, as far as Koora knows. */
export async function listDatasetPurposes(organisationId: string, ids?: readonly string[]): Promise<DatasetPurposeView[]> {
  return (await load(organisationId, ids)).map((d) => d.view).filter((v) => v.rows > 0);
}

/** More values than this is a name or an ID, not a list to choose from. */
const MAX_CHOICES = 30;

async function contentsOf(organisationId: string, datasetId: string): Promise<ColumnContents> {
  const [values, highest] = await Promise.all([
    prisma.$queryRaw<Array<{ key: string; value: string; rows: number }>>`
      SELECT "key", "value", "rows" FROM (
        SELECT e.key AS "key", e.value #>> '{}' AS "value", count(*)::int AS "rows", count(*) OVER (PARTITION BY e.key) AS "kinds"
        FROM "DatasetRow" r CROSS JOIN LATERAL jsonb_each(r."attributes") e
        WHERE r."organisationId" = ${organisationId} AND r."datasetId" = ${datasetId} AND jsonb_typeof(e.value) = 'string'
        GROUP BY e.key, e.value
      ) v WHERE "kinds" <= ${MAX_CHOICES} ORDER BY "rows" DESC, "value"`,
    prisma.$queryRaw<Array<{ key: string; highest: number }>>`
      SELECT e.key AS "key", max((e.value #>> '{}')::double precision) AS "highest"
      FROM "DatasetRow" r CROSS JOIN LATERAL jsonb_each(r."attributes") e
      WHERE r."organisationId" = ${organisationId} AND r."datasetId" = ${datasetId} AND jsonb_typeof(e.value) = 'number'
      GROUP BY e.key`,
  ]);
  const out: ColumnContents = { values: {}, highest: Object.fromEntries(highest.map((h) => [h.key, h.highest])) };
  for (const { key, value, rows } of values) (out.values[key] ??= []).push({ value, rows });
  return out;
}

/** One dataset with everything the form asks about, filled in as well as Koora can. */
export async function getPurposeSetup(organisationId: string, datasetId: string): Promise<PurposeSetup> {
  const [found] = await load(organisationId, [datasetId]);
  if (!found) throw new PurposeError('Dataset not found.', 404);
  const contents = await contentsOf(organisationId, datasetId);
  const { about, columns, view } = found;
  const roles = about ? { ...usualChoices(about.purpose, about.roles.columns, contents), ...about.roles } : { columns: {} };
  return { ...view, ...contents, columns, roles };
}

/** How the people in a dataset are matched with the employee list. */
export type PeopleLink = { state: 'already' } | { state: 'made'; linkId: string; check: LinkCheck } | { state: 'none'; reason: string };

const IDENTIFIERS = ['employee.externalId', 'employee.email', 'employee.fullName'] as const;
/** Fewer matches than this is more likely chance, or another company's people. */
const LEAST_MATCHED = 0.5;

async function linkPeople(organisationId: string, userId: string, personField: string): Promise<PeopleLink> {
  const existing = await prisma.datasetLink.findFirst({
    where: { organisationId, archivedAt: null, fromField: personField, toField: { startsWith: 'employee.' } },
  });
  if (existing) return { state: 'already' };
  let best: { field: string; share: number } | null = null;
  for (const field of IDENTIFIERS) {
    try {
      const check = await checkDatasetLink(organisationId, personField, field);
      const share = check.matched / check.rows;
      if (!best || share > best.share) best = { field, share };
    } catch (err) {
      if (!(err instanceof DatasetLinkError)) throw err;
    }
  }
  if (!best || best.share < LEAST_MATCHED) return { state: 'none', reason: 'Too few of these people match your employee list by ID, email or name.' };
  try {
    const { link, check } = await createDatasetLink(organisationId, userId, personField, best.field);
    return { state: 'made', linkId: link.id, check };
  } catch (err) {
    if (err instanceof DatasetLinkError) return { state: 'none', reason: err.message };
    throw err;
  }
}

export interface ConfirmedPurpose {
  dataset: { id: string; key: string; name: string; purpose: DatasetPurpose; roles: DatasetRoles };
  /** Columns only Owners and Admins can see from now on. */
  closed: Array<{ id: string; label: string }>;
  people: PeopleLink;
}

/** Says a dataset is none of these, so its cards are not offered again. */
export async function setDatasetAside(organisationId: string, datasetId: string): Promise<{ id: string; name: string }> {
  const dataset = await prisma.dataset.findFirst({ where: { id: datasetId, organisationId } });
  if (!dataset) throw new PurposeError('Dataset not found.', 404);
  await prisma.dataset.update({ where: { id: dataset.id }, data: { purpose: OTHER_PURPOSE } });
  return { id: dataset.id, name: dataset.name };
}

export async function confirmPurpose(
  organisationId: string,
  userId: string,
  datasetId: string,
  input: { purpose: DatasetPurpose; roles: DatasetRoles },
): Promise<ConfirmedPurpose> {
  const [found] = await load(organisationId, [datasetId]);
  if (!found) throw new PurposeError('Dataset not found.', 404);
  const { purpose, roles } = input;
  const chosen = Object.values(roles.columns).filter(Boolean);
  if (new Set(chosen).size < chosen.length) throw new PurposeError('Each column can be used once. Choose a different column for each.', 422);
  const about = purposeOf({ name: found.dataset.name, purpose, roles }, found.columns);
  if (!about) {
    const missing = PURPOSE_ROLES[purpose].filter((r) => r.required && !roles.columns[r.key]).map((r) => r.label.toLowerCase());
    throw new PurposeError(missing.length ? `Choose a column for: ${missing.join(', ')}.` : 'One of those columns cannot be used that way. Choose another.', 422);
  }
  const dataset = await prisma.dataset.update({ where: { id: datasetId }, data: { purpose, roles: about.roles as object } });
  const closed = await restrictPay(prisma, dataset);
  const people = await linkPeople(organisationId, userId, `${dataset.key}.attr.${about.roles.columns.person}`);
  return { dataset: { id: dataset.id, key: dataset.key, name: dataset.name, purpose, roles: about.roles }, closed, people };
}

/** The datasets that hold reviews, pay or leave and have rows, with every choice filled in. */
export async function purposedDatasets(organisationId: string): Promise<Array<{ key: string; purpose: DatasetPurpose; roles: DatasetRoles }>> {
  const known = (await listDatasetPurposes(organisationId)).filter((d) => d.purpose !== null);
  const setups = await Promise.all(known.map((d) => getPurposeSetup(organisationId, d.id)));
  return setups.map(({ key, purpose, roles }) => ({ key, purpose: purpose!, roles }));
}
