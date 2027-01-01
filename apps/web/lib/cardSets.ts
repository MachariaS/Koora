// Ready-made dashboards built on the server (F5), from what the organisation
// has: one for its reviews, pay or leave once someone has checked which column
// is which, and one that follows people from hire to performance.

import { cardSetFor, journeySet, type CardSet } from '@koora/agent';
import { confirmPurpose, getMetricFields, getPurposeSetup, purposedDatasets, setDatasetAside } from '@koora/analytics';
import { prisma, type DatasetPurpose, type DatasetRoles } from '@koora/db';
import type { SessionUser } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

export interface CardSetResult {
  dashboard: { id: string; name: string } | null;
  leftOut: CardSet['leftOut'];
  /** Columns only Owners and Admins can see from now on. */
  closed: string[];
  people: { state: 'already' } | { state: 'made'; by: string; matchPercent: number } | { state: 'none'; reason: string };
}

/** The name, with a number after it when this person already has a dashboard called that. */
async function freeName(user: SessionUser, name: string): Promise<string> {
  const mine = await prisma.dashboardLayout.findMany({
    where: { organisationId: user.organisationId, createdByUserId: user.id, name: { startsWith: name } },
    select: { name: true },
  });
  const taken = new Set(mine.map((l) => l.name));
  let free = name;
  for (let n = 2; taken.has(free); n += 1) free = `${name} ${n}`;
  return free;
}

async function createDashboard(user: SessionUser, name: string, set: CardSet) {
  const layout = await prisma.dashboardLayout.create({
    data: {
      organisationId: user.organisationId,
      createdByUserId: user.id,
      name,
      isDefault: false,
      layoutConfig: JSON.parse(JSON.stringify(set.layout)),
    },
    select: { id: true, name: true },
  });
  await audit(user, 'dashboard.create', { type: 'dashboard', id: layout.id, label: layout.name }, { readyMade: true });
  return layout;
}

/** Says a dataset holds none of the things Koora has cards for. */
export async function leaveOut(user: SessionUser, datasetId: string): Promise<void> {
  const { id, name } = await setDatasetAside(user.organisationId, datasetId);
  await audit(user, 'dataset.purpose', { type: 'dataset', id, label: name }, { purpose: 'other' });
}

/** Saves which column is which, with everything that follows from it, and makes the dashboard if asked. */
export async function setUpCards(
  user: SessionUser,
  input: { datasetId: string; purpose: DatasetPurpose; roles: DatasetRoles; dashboard: boolean },
): Promise<CardSetResult> {
  const { organisationId } = user;
  const { dataset, closed, people } = await confirmPurpose(organisationId, user.id, input.datasetId, input);

  await audit(user, 'dataset.purpose', { type: 'dataset', id: dataset.id, label: dataset.name }, { purpose: dataset.purpose });
  for (const field of closed) {
    await audit(user, 'team.field_access', { type: 'field', id: field.id, label: `${dataset.name}: ${field.label}` }, { restricted: true });
  }
  if (people.state === 'made') {
    const { linkId, check } = people;
    await audit(
      user,
      'dataset_link.update',
      { type: 'dataset_link', id: linkId, label: `${check.from.dataset} to ${check.to.dataset}` },
      { created: true, from: check.from.key, to: check.to.key, matchPercent: check.matchPercent },
    );
  }

  const made: CardSetResult = {
    dashboard: null,
    leftOut: [],
    closed: closed.map((c) => c.label),
    people: people.state === 'made' ? { state: 'made', by: people.check.to.label, matchPercent: people.check.matchPercent } : people,
  };
  if (!input.dashboard) return made;
  // Read again, so a choice left empty has its usual answer and the new link's fields are there.
  const [{ roles }, fields] = await Promise.all([getPurposeSetup(organisationId, dataset.id), getMetricFields(organisationId)]);
  const set = cardSetFor({ key: dataset.key, purpose: dataset.purpose, roles }, fields);
  return { ...made, dashboard: await createDashboard(user, await freeName(user, set.name), set), leftOut: set.leftOut };
}

/** The dashboard from hire to performance. Null when there is nothing in Koora for it to show yet. */
export async function createJourney(user: SessionUser, name: string): Promise<Pick<CardSetResult, 'leftOut'> & { dashboard: { id: string; name: string } } | null> {
  const { organisationId } = user;
  const [employees, roles, applications, offers, datasets, fields] = await Promise.all([
    prisma.employee.count({ where: { organisationId } }),
    prisma.pipelineRole.count({ where: { organisationId } }),
    prisma.application.count({ where: { pipelineRole: { organisationId } } }),
    prisma.offer.count({ where: { organisationId } }),
    purposedDatasets(organisationId),
    getMetricFields(organisationId),
  ]);
  const seesPay = user.role === 'OWNER' || user.role === 'ADMIN';
  const set = journeySet({ employees, roles, applications, offers }, datasets, fields, seesPay);
  return set && { dashboard: await createDashboard(user, name, set), leftOut: set.leftOut };
}
