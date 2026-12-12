import { prisma } from '@koora/db';
import { createTestOrg } from '@koora/db/src/testing';

const DAY_MS = 86_400_000;
export const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

/**
 * One organisation with a small, fully known data set. Counts asserted in the
 * tests are derived from this list, so change both together.
 *
 * Employees (6): 5 in post today, 1 left 20 days ago.
 *   Engineering: e1 (L3, Nairobi, FULL_TIME, ACTIVE, 400d), e2 (L4, Nairobi, FULL_TIME, ACTIVE, 10d),
 *                e5 (no level, Nairobi, INTERN, ON_LEAVE, 45d)
 *   Sales:       e3 (L3, Remote, PART_TIME, ACTIVE, 200d), e4 (L2, Remote, CONTRACTOR, INACTIVE, 300d, left 20d)
 *   Marketing:   e6 (L1, Lagos, FULL_TIME, ACTIVE, 5d)
 * Roles (4): r1 Eng OPEN (opened 20d), r2 Eng FILLED (55d → 20d), r3 Sales FILLED (50d → 30d), r4 Sales CLOSED (200d)
 * Applications (5): Applied ×2, Interview ×1, Offer ×2; sources LinkedIn ×3, Referral ×2
 * Offers (4): ACCEPTED 100k (25d), ACCEPTED 120k (35d), DECLINED 90k (10d), PENDING 80k (5d)
 */
export async function seedAnalyticsOrg() {
  const org = await createTestOrg(prisma, 'Analytics Fixture Org');
  const organisationId = org.id;

  await prisma.employee.createMany({
    data: [
      { organisationId, fullName: 'E One', department: 'Engineering', level: 'L3', location: 'Nairobi', employmentType: 'FULL_TIME', status: 'ACTIVE', startDate: daysAgo(400) },
      { organisationId, fullName: 'E Two', department: 'Engineering', level: 'L4', location: 'Nairobi', employmentType: 'FULL_TIME', status: 'ACTIVE', startDate: daysAgo(10) },
      { organisationId, fullName: 'E Three', department: 'Sales', level: 'L3', location: 'Remote', employmentType: 'PART_TIME', status: 'ACTIVE', startDate: daysAgo(200) },
      { organisationId, fullName: 'E Four', department: 'Sales', level: 'L2', location: 'Remote', employmentType: 'CONTRACTOR', status: 'INACTIVE', startDate: daysAgo(300), endDate: daysAgo(20) },
      { organisationId, fullName: 'E Five', department: 'Engineering', level: null, location: 'Nairobi', employmentType: 'INTERN', status: 'ON_LEAVE', startDate: daysAgo(45) },
      { organisationId, fullName: 'E Six', department: 'Marketing', level: 'L1', location: 'Lagos', employmentType: 'FULL_TIME', status: 'ACTIVE', startDate: daysAgo(5) },
    ],
  });

  const role = (title: string, department: string, status: 'OPEN' | 'FILLED' | 'CLOSED', openedAt: Date, filledAt?: Date) =>
    prisma.pipelineRole.create({ data: { organisationId, title, department, status, openedAt, filledAt: filledAt ?? null } });
  const r1 = await role('Backend Engineer', 'Engineering', 'OPEN', daysAgo(20));
  const r2 = await role('Frontend Engineer', 'Engineering', 'FILLED', daysAgo(55), daysAgo(20));
  const r3 = await role('Account Executive', 'Sales', 'FILLED', daysAgo(50), daysAgo(30));
  await role('Sales Lead', 'Sales', 'CLOSED', daysAgo(200));

  const app = (pipelineRoleId: string, stage: string, status: 'ACTIVE' | 'HIRED' | 'REJECTED', source: string) =>
    prisma.application.create({ data: { pipelineRoleId, candidateName: 'Candidate', stage, status, source } });
  await app(r1.id, 'Applied', 'ACTIVE', 'LinkedIn');
  const a2 = await app(r1.id, 'Interview', 'ACTIVE', 'Referral');
  const a3 = await app(r2.id, 'Offer', 'HIRED', 'LinkedIn');
  const a4 = await app(r3.id, 'Offer', 'HIRED', 'Referral');
  const a5 = await app(r3.id, 'Applied', 'REJECTED', 'LinkedIn');

  const offer = (applicationId: string, status: 'ACCEPTED' | 'DECLINED' | 'PENDING', baseSalary: number, extendedAt: Date) =>
    prisma.offer.create({ data: { organisationId, applicationId, status, baseSalary, currency: 'USD', extendedAt } });
  await offer(a3.id, 'ACCEPTED', 100_000, daysAgo(25));
  await offer(a4.id, 'ACCEPTED', 120_000, daysAgo(35));
  await offer(a2.id, 'DECLINED', 90_000, daysAgo(10));
  await offer(a5.id, 'PENDING', 80_000, daysAgo(5));

  return organisationId;
}

/** A second organisation whose rows must never show up in the first one's numbers. */
export async function seedNoiseOrg() {
  const org = await createTestOrg(prisma, 'Noise Org');
  const organisationId = org.id;
  await prisma.employee.create({
    data: { organisationId, fullName: 'Noise', department: 'Engineering', level: 'L3', location: 'Nairobi', employmentType: 'FULL_TIME', startDate: daysAgo(10) },
  });
  const role = await prisma.pipelineRole.create({ data: { organisationId, title: 'Noise role', status: 'OPEN', openedAt: daysAgo(3) } });
  const application = await prisma.application.create({ data: { pipelineRoleId: role.id, candidateName: 'Noise', stage: 'Applied', source: 'LinkedIn' } });
  await prisma.offer.create({ data: { organisationId, applicationId: application.id, status: 'ACCEPTED', baseSalary: 999_999, extendedAt: daysAgo(3) } });
  return organisationId;
}
