// Organisation metric registry (F2.5). The agent proposes a metric with
// propose_metric; it lands here only when a person approves that item, and
// undoing the approval archives it again. Every function is scoped to the
// caller's organisation.

import { prisma } from '@koora/db';
import type { OrgMetric, Prisma } from '@prisma/client';
import {
  describeMetricConfig,
  getMetricFields,
  restrictedFieldsUsed,
  validateMetricConfig,
  type MetricConfig,
  type MetricFieldRegistry,
} from '@koora/analytics';
import { registerProposalHandler, VersionError } from './versions';
import type { ApprovedMetric } from './tools';

export interface OrgMetricView {
  id: string;
  key: string;
  name: string;
  description: string;
  config: MetricConfig;
  fieldsUsed: string[];
  archived: boolean;
  /** How it is worked out, in words; null when the config no longer runs. */
  formula: string | null;
  filters: string[];
  window: string | null;
  /** Why it no longer runs, if it does not. */
  error: string | null;
  /** The agent change that proposed it, if any. */
  versionId: string | null;
  createdAt: string;
}

function toView(row: OrgMetric, fields: MetricFieldRegistry): OrgMetricView {
  const checked = validateMetricConfig(row.config, fields);
  const described = checked.ok ? describeMetricConfig(checked.config, fields) : null;
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    config: row.config as unknown as MetricConfig,
    fieldsUsed: row.fieldsUsed,
    archived: row.archivedAt !== null,
    formula: described?.formula ?? null,
    filters: described?.filters ?? [],
    window: described?.window ?? null,
    error: checked.ok ? null : checked.error,
    versionId: row.versionId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Metrics the organisation approved and has not archived, without restricted fields; the agent and digest see these. */
export async function loadApprovedMetrics(organisationId: string): Promise<ApprovedMetric[]> {
  const rows = await prisma.orgMetric.findMany({
    where: { organisationId, archivedAt: null },
    orderBy: { name: 'asc' },
  });
  // A config that no longer validates (say a field was renamed) is left out
  // rather than handed to the agent.
  const fields = await getMetricFields(organisationId);
  return rows.flatMap((r) => {
    const checked = validateMetricConfig(r.config, fields);
    // Restricted fields (F3.6) stay with Owners and Admins: never the AI or the digest.
    if (!checked.ok || restrictedFieldsUsed(checked.config, fields).length) return [];
    return [{ key: r.key, name: r.name, description: r.description, config: checked.config }];
  });
}

export async function listOrgMetrics(organisationId: string, opts: { includeArchived?: boolean } = {}): Promise<OrgMetricView[]> {
  const rows = await prisma.orgMetric.findMany({
    where: { organisationId, ...(opts.includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
  });
  const fields = await getMetricFields(organisationId);
  return rows.map((r) => toView(r, fields));
}

/** Archives or restores a metric. Archiving keeps the row, so it can come back. */
export async function setOrgMetricArchived(organisationId: string, id: string, archived: boolean): Promise<OrgMetricView> {
  const row = await prisma.orgMetric.findUnique({ where: { id } });
  if (!row || row.organisationId !== organisationId) throw new VersionError('Not found.', 404);
  const fields = await getMetricFields(organisationId);
  if (!archived) {
    const checked = validateMetricConfig(row.config, fields);
    if (!checked.ok) throw new VersionError(`This metric can no longer run: ${checked.error}`);
  }
  const saved = await prisma.orgMetric.update({
    where: { id },
    data: { archivedAt: archived ? (row.archivedAt ?? new Date()) : null },
  });
  return toView(saved, fields);
}

export function metricKeyFor(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `org-${slug || 'metric'}`;
}

/** A key no other metric of the organisation uses, archived ones included. */
async function freeKey(organisationId: string, name: string): Promise<string> {
  const base = metricKeyFor(name);
  const taken = new Set(
    (
      await prisma.orgMetric.findMany({
        where: { organisationId, key: { startsWith: base } },
        select: { key: true },
      })
    ).map((r) => r.key),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

registerProposalHandler('propose_metric', {
  async apply(item, ctx) {
    // Checked again on approval: the schema may have changed since the proposal.
    const checked = validateMetricConfig(item.metric.config, await getMetricFields(ctx.organisationId));
    if (!checked.ok) throw new VersionError(`Metric "${item.metric.name}" is not valid: ${checked.error}`);
    await prisma.orgMetric.create({
      data: {
        organisationId: ctx.organisationId,
        key: await freeKey(ctx.organisationId, item.metric.name),
        name: item.metric.name.slice(0, 60),
        description: item.metric.description.slice(0, 300),
        config: checked.config as unknown as Prisma.InputJsonValue,
        fieldsUsed: item.metric.fieldsUsed,
        createdByUserId: ctx.userId,
        versionId: ctx.versionId,
        itemId: item.id,
      },
    });
  },
  async undo(item, ctx) {
    await prisma.orgMetric.updateMany({
      where: { organisationId: ctx.organisationId, versionId: ctx.versionId, itemId: item.id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
  },
});
