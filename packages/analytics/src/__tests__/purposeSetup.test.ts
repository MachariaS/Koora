import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import { PurposeError, confirmPurpose, getMetricFields, getPurposeSetup, listDatasetPurposes, purposedDatasets, setDatasetAside } from '..';

describe.skipIf(!hasTestDatabase)('saying what a dataset holds (F5)', () => {
  let orgId: string;
  let userId: string;
  const ids: Record<string, string> = {};
  const restricted = async (entity: string) =>
    (await prisma.fieldDefinition.findMany({ where: { organisationId: orgId, entity, restricted: true }, select: { key: true } })).map((d) => d.key);
  const linksOf = (entity: string) => prisma.datasetLink.findMany({ where: { organisationId: orgId, archivedAt: null, fromField: { startsWith: `${entity}.` } } });

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Purpose Setup Org')).id;
    userId = (await createTestUser(prisma, { organisationId: orgId })).id;
    await seedPeopleSample(prisma, orgId, { links: false });
    for (const d of await prisma.dataset.findMany({ where: { organisationId: orgId } })) ids[d.key] = d.id;
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('recognises each tab of the sample, and leaves out a dataset with no rows', async () => {
    const empty = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_salaries', name: 'Salaries' } });
    const found = await listDatasetPurposes(orgId);
    expect(found.map(({ key, purpose, confirmed, rows }) => [key, purpose, confirmed, rows])).toEqual([
      ['ds_performance_reviews', 'performance', false, 191],
      ['ds_compensation', 'pay', false, expect.any(Number)],
      ['ds_time_off', 'leave', false, expect.any(Number)],
    ]);
    await prisma.dataset.delete({ where: { id: empty.id } });
  });

  it('fills in every choice from what the columns hold', async () => {
    const reviews = await getPurposeSetup(orgId, ids.ds_performance_reviews!);
    expect(reviews.roles).toEqual({ low: 2, columns: { person: 'employee_id', rating: 'rating', period: 'cycle', date: 'review_date' } });
    expect(reviews.highest.rating).toBe(5);
    // An ID is not a list to choose from, so it is never sent.
    expect(Object.keys(reviews.values)).toEqual(['cycle']);

    const pay = await getPurposeSetup(orgId, ids.ds_compensation!);
    expect(pay.roles).toMatchObject({ currency: 'KES', frequency: 'Monthly', columns: { person: 'employee_id', amount: 'amount', currency: 'currency', frequency: 'frequency', date: 'effective_date' } });
    expect(pay.values.currency!.map((v) => v.value)).toContain('GBP');

    const leave = await getPurposeSetup(orgId, ids.ds_time_off!);
    expect(leave.roles).toMatchObject({ taken: ['Approved'], columns: { person: 'employee_id', days: 'days', date: 'start_date', type: 'leave_type', status: 'status' } });
  });

  it('closes pay to Members and joins the people to the employee list', async () => {
    expect(await restricted('ds_compensation')).toEqual([]);
    const setup = await getPurposeSetup(orgId, ids.ds_compensation!);
    const done = await confirmPurpose(orgId, userId, ids.ds_compensation!, { purpose: 'pay', roles: setup.roles });
    expect(done.closed.map((c) => c.label)).toEqual(['Amount']);
    expect(done.people).toMatchObject({ state: 'made', check: { matchPercent: 100 } });
    expect(await restricted('ds_compensation')).toEqual(['amount']);
    const [link] = await linksOf('ds_compensation');
    expect(link).toMatchObject({ fromField: 'ds_compensation.attr.employee_id', toField: 'employee.externalId' });
    expect((await getMetricFields(orgId))[`ds_compensation.rel.${link!.id}.employee.department`]!.dimension).toBe('department');

    // Confirming it again changes nothing that is already in place.
    const again = await confirmPurpose(orgId, userId, ids.ds_compensation!, { purpose: 'pay', roles: setup.roles });
    expect([again.closed, again.people]).toEqual([[], { state: 'already' }]);
    expect(await linksOf('ds_compensation')).toHaveLength(1);
    expect(await getPurposeSetup(orgId, ids.ds_compensation!)).toMatchObject({ confirmed: true, purpose: 'pay' });
  });

  it('leaves ratings open, and says so when the people are not in the employee list', async () => {
    const setup = await getPurposeSetup(orgId, ids.ds_performance_reviews!);
    const done = await confirmPurpose(orgId, userId, ids.ds_performance_reviews!, { purpose: 'performance', roles: { ...setup.roles, low: 1 } });
    expect([done.closed, done.people.state]).toEqual([[], 'made']);
    expect((await getPurposeSetup(orgId, ids.ds_performance_reviews!)).roles.low).toBe(1);

    const other = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_ratings', name: 'Ratings' } });
    await prisma.fieldDefinition.createMany({
      data: [
        { organisationId: orgId, entity: 'ds_ratings', key: 'staff_name', label: 'Staff name', type: 'string' },
        { organisationId: orgId, entity: 'ds_ratings', key: 'rating', label: 'Rating', type: 'number' },
      ],
    });
    await prisma.datasetRow.createMany({
      data: ['Someone else', 'Another person', 'Person 1'].map((staff_name, i) => ({ organisationId: orgId, datasetId: other.id, attributes: { staff_name, rating: i + 1 } })),
    });
    const strangers = await confirmPurpose(orgId, userId, other.id, { purpose: 'performance', roles: { columns: { person: 'staff_name', rating: 'rating' } } });
    expect(strangers.people).toEqual({ state: 'none', reason: 'Too few of these people match your employee list by ID, email or name.' });
    await prisma.dataset.delete({ where: { id: other.id } });
  });

  it('refuses a choice that cannot work, in words that say what to change', async () => {
    const confirm = (roles: object, purpose = 'leave' as const) => confirmPurpose(orgId, userId, ids.ds_time_off!, { purpose, roles: { columns: roles } });
    await expect(confirm({ person: 'employee_id', days: 'days' })).rejects.toThrow('Choose a column for: first day.');
    await expect(confirm({ person: 'employee_id', days: 'days', date: 'start_date', type: 'status', status: 'status' })).rejects.toThrow('Each column can be used once.');
    await expect(confirm({ person: 'employee_id', days: 'leave_type', date: 'start_date' })).rejects.toThrow('cannot be used that way');
    await expect(getPurposeSetup(orgId, 'someone-elses')).rejects.toMatchObject({ status: 404 });
    await expect(setDatasetAside(orgId, 'someone-elses')).rejects.toBeInstanceOf(PurposeError);
  });

  it('stops offering a dataset someone sets aside', async () => {
    await setDatasetAside(orgId, ids.ds_time_off!);
    expect((await listDatasetPurposes(orgId)).find((d) => d.key === 'ds_time_off')).toMatchObject({ purpose: null, setAside: true });
    expect((await purposedDatasets(orgId)).map((d) => d.key)).toEqual(['ds_performance_reviews', 'ds_compensation']);
    // Its columns are still there to look at, should someone change their mind.
    expect((await getPurposeSetup(orgId, ids.ds_time_off!)).columns).toHaveLength(7);
  });
});
