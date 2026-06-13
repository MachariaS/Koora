import {
  PrismaClient,
  Role,
  DataSourceKind,
  DataSourceStatus,
  EmployeeStatus,
  EmploymentType,
  PipelineRoleStatus,
  ApplicationStatus,
  OfferStatus,
} from '@prisma/client';

const prisma = new PrismaClient();

// ── Date helpers ──────────────────────────────────────────────────────────────

function dateMonthsAgo(months: number, dayOfMonth = 15): Date {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  d.setDate(Math.min(Math.max(dayOfMonth, 1), 28));
  d.setHours(12, 0, 0, 0);
  return d;
}

function dateDaysAgo(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(12, 0, 0, 0);
  return d;
}

// ── Employee data pools ──────────────────────────────────────────────────────

const FIRST_NAMES = [
  'Alice', 'Bob', 'Carol', 'David', 'Grace', 'Brian', 'Faith', 'Kevin', 'Mercy', 'Peter',
  'Lucy', 'James', 'Ann', 'Daniel', 'Joyce', 'Samuel', 'Esther', 'Michael', 'Susan', 'Joseph',
  'Ruth', 'Patrick', 'Diana', 'Eric', 'Beatrice',
];

const LAST_NAMES = [
  'Kamau', 'Omondi', 'Njeri', 'Mwangi', 'Wanjiru', 'Otieno', 'Achieng', 'Kiprotich', 'Wafula',
  'Cheruiyot', 'Nyambura', 'Kibet', 'Adhiambo', 'Maina', 'Wambui', 'Korir', 'Mutua', 'Akinyi',
  'Njoroge', 'Macharia',
];

const DEPARTMENTS = ['Engineering', 'Sales', 'Product', 'Marketing', 'People'];
// Weighted picks: Engineering x3, Sales x2, Product x2, Marketing x1, People x1
const DEPT_WEIGHTS = [0, 0, 0, 1, 1, 2, 2, 3, 4];

const LOCATIONS = ['Nairobi', 'Lagos', 'Cape Town', 'London', 'Remote'];
// Weighted picks: Nairobi x3, Lagos x1, Cape Town x1, London x1, Remote x1
const LOCATION_WEIGHTS = [0, 0, 0, 1, 2, 3, 4];

const LEVELS = ['Junior', 'Mid', 'Senior', 'Lead', 'Director'];
// Weighted picks: Junior x2, Mid x3, Senior x3, Lead x1, Director x1
const LEVEL_WEIGHTS = [0, 0, 1, 1, 1, 2, 2, 2, 3, 4];

const EMPLOYMENT_TYPES = [
  EmploymentType.FULL_TIME,
  EmploymentType.PART_TIME,
  EmploymentType.CONTRACTOR,
  EmploymentType.INTERN,
];
// Weighted picks: FULL_TIME x7, PART_TIME x1, CONTRACTOR x1, INTERN x1
const EMPLOYMENT_TYPE_WEIGHTS = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3];

const TITLES: Record<string, Record<string, string>> = {
  Engineering: {
    Junior: 'Software Engineer I',
    Mid: 'Software Engineer II',
    Senior: 'Senior Software Engineer',
    Lead: 'Staff Engineer',
    Director: 'Engineering Director',
  },
  Sales: {
    Junior: 'Sales Associate',
    Mid: 'Account Executive',
    Senior: 'Senior Account Executive',
    Lead: 'Sales Team Lead',
    Director: 'VP of Sales',
  },
  Product: {
    Junior: 'Associate Product Manager',
    Mid: 'Product Manager',
    Senior: 'Senior Product Manager',
    Lead: 'Group Product Manager',
    Director: 'VP of Product',
  },
  Marketing: {
    Junior: 'Marketing Associate',
    Mid: 'Marketing Manager',
    Senior: 'Senior Marketing Manager',
    Lead: 'Marketing Lead',
    Director: 'CMO',
  },
  People: {
    Junior: 'HR Coordinator',
    Mid: 'HR Business Partner',
    Senior: 'Senior HRBP',
    Lead: 'People Operations Lead',
    Director: 'Head of People',
  },
};

const EMP_COUNT = 50;
// Employees who have since left the company (drives attrition rate).
const DEPARTURE_INDICES = new Set([5, 15, 25, 35]);

function startMonthsAgoFor(i: number): number {
  // Spreads start dates across the last 18 months, with more recent indices
  // joining more recently — produces a growing headcount trend.
  return Math.max(0, 18 - Math.floor((i / EMP_COUNT) * 19));
}

// ── Candidate / application data ─────────────────────────────────────────────

const CANDIDATE_NAMES = [
  'Wanjiku Kariuki', 'Brian Otieno', 'Faith Mumbi', 'Kevin Macharia', 'Linda Achieng',
  'Tom Kiplagat', 'Susan Wairimu', 'Eric Mwendwa', 'Diana Chebet', 'Patrick Owino',
  'Mercy Nduta', 'James Korir', 'Grace Wanjala', 'Daniel Kiptoo', 'Esther Nyong',
  'Victor Mbugua', 'Caroline Atieno', 'Henry Wekesa', 'Christine Auma', 'Dennis Kiprono',
  'Agnes Wangari', 'Stephen Otiende', 'Winnie Chepkemoi', 'Charles Njoroge', 'Florence Adoyo',
  'Robert Kiplimo',
];

const SOURCES = ['LinkedIn', 'Referral', 'Indeed', 'Company Website', 'LinkedIn'];

interface RoleDef {
  externalId: string;
  title: string;
  department: string;
  status: PipelineRoleStatus;
  openedAtDaysAgo: number;
  filledAtDaysAgo?: number;
}

const ROLE_DEFS: RoleDef[] = [
  { externalId: 'REQ-001', title: 'Senior Software Engineer', department: 'Engineering', status: PipelineRoleStatus.OPEN, openedAtDaysAgo: 25 },
  { externalId: 'REQ-002', title: 'Backend Engineer', department: 'Engineering', status: PipelineRoleStatus.FILLED, openedAtDaysAgo: 75, filledAtDaysAgo: 20 },
  { externalId: 'REQ-003', title: 'Product Designer', department: 'Product', status: PipelineRoleStatus.OPEN, openedAtDaysAgo: 18 },
  { externalId: 'REQ-004', title: 'Account Executive', department: 'Sales', status: PipelineRoleStatus.FILLED, openedAtDaysAgo: 50, filledAtDaysAgo: 10 },
  { externalId: 'REQ-005', title: 'Marketing Manager', department: 'Marketing', status: PipelineRoleStatus.ON_HOLD, openedAtDaysAgo: 40 },
  { externalId: 'REQ-006', title: 'HR Business Partner', department: 'People', status: PipelineRoleStatus.CLOSED, openedAtDaysAgo: 100 },
  { externalId: 'REQ-007', title: 'Staff Engineer', department: 'Engineering', status: PipelineRoleStatus.OPEN, openedAtDaysAgo: 10 },
  { externalId: 'REQ-008', title: 'Sales Development Rep', department: 'Sales', status: PipelineRoleStatus.OPEN, openedAtDaysAgo: 14 },
  { externalId: 'REQ-009', title: 'Product Manager', department: 'Product', status: PipelineRoleStatus.FILLED, openedAtDaysAgo: 60, filledAtDaysAgo: 18 },
];

interface ApplicationDef {
  roleIndex: number;
  stage: string;
  status: ApplicationStatus;
  appliedAtDaysAgo: number;
  hiredAtDaysAgo?: number;
  rejectedAtDaysAgo?: number;
}

const APPLICATION_DEFS: ApplicationDef[] = [
  // REQ-001 — Senior Software Engineer (OPEN)
  { roleIndex: 0, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 8 },
  { roleIndex: 0, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 5 },
  { roleIndex: 0, stage: 'Phone Screen', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 15 },
  { roleIndex: 0, stage: 'Onsite', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 20 },

  // REQ-002 — Backend Engineer (FILLED)
  { roleIndex: 1, stage: 'Hired', status: ApplicationStatus.HIRED, appliedAtDaysAgo: 70, hiredAtDaysAgo: 20 },
  { roleIndex: 1, stage: 'Rejected', status: ApplicationStatus.REJECTED, appliedAtDaysAgo: 65, rejectedAtDaysAgo: 30 },

  // REQ-003 — Product Designer (OPEN)
  { roleIndex: 2, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 10 },
  { roleIndex: 2, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 6 },
  { roleIndex: 2, stage: 'Phone Screen', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 14 },
  { roleIndex: 2, stage: 'Technical Interview', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 16 },

  // REQ-004 — Account Executive (FILLED)
  { roleIndex: 3, stage: 'Hired', status: ApplicationStatus.HIRED, appliedAtDaysAgo: 45, hiredAtDaysAgo: 10 },
  { roleIndex: 3, stage: 'Offer', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 40 },

  // REQ-005 — Marketing Manager (ON_HOLD)
  { roleIndex: 4, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 30 },
  { roleIndex: 4, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 28 },
  { roleIndex: 4, stage: 'Phone Screen', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 35 },

  // REQ-006 — HR Business Partner (CLOSED)
  { roleIndex: 5, stage: 'Rejected', status: ApplicationStatus.REJECTED, appliedAtDaysAgo: 90, rejectedAtDaysAgo: 60 },
  { roleIndex: 5, stage: 'Rejected', status: ApplicationStatus.REJECTED, appliedAtDaysAgo: 85, rejectedAtDaysAgo: 55 },

  // REQ-007 — Staff Engineer (OPEN)
  { roleIndex: 6, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 8 },
  { roleIndex: 6, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 6 },
  { roleIndex: 6, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 3 },
  { roleIndex: 6, stage: 'Technical Interview', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 9 },

  // REQ-008 — Sales Development Rep (OPEN)
  { roleIndex: 7, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 10 },
  { roleIndex: 7, stage: 'Applied', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 7 },
  { roleIndex: 7, stage: 'Onsite', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 12 },

  // REQ-009 — Product Manager (FILLED)
  { roleIndex: 8, stage: 'Hired', status: ApplicationStatus.HIRED, appliedAtDaysAgo: 55, hiredAtDaysAgo: 18 },
  { roleIndex: 8, stage: 'Offer', status: ApplicationStatus.ACTIVE, appliedAtDaysAgo: 50 },
];

// Offers, keyed by index into APPLICATION_DEFS.
const OFFER_DEFS: Array<{
  applicationIndex: number;
  status: OfferStatus;
  baseSalary: number;
  extendedAtDaysAgo: number;
  respondedByDaysAgo?: number;
}> = [
  { applicationIndex: 4, status: OfferStatus.ACCEPTED, baseSalary: 145000, extendedAtDaysAgo: 25, respondedByDaysAgo: 20 },
  { applicationIndex: 10, status: OfferStatus.ACCEPTED, baseSalary: 110000, extendedAtDaysAgo: 15, respondedByDaysAgo: 10 },
  { applicationIndex: 24, status: OfferStatus.ACCEPTED, baseSalary: 160000, extendedAtDaysAgo: 22, respondedByDaysAgo: 18 },
  { applicationIndex: 11, status: OfferStatus.DECLINED, baseSalary: 105000, extendedAtDaysAgo: 40, respondedByDaysAgo: 35 },
  { applicationIndex: 25, status: OfferStatus.PENDING, baseSalary: 150000, extendedAtDaysAgo: 12 },
];

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const org = await prisma.organisation.create({
    data: {
      name: 'Acme Corp',
      slug: 'acme-corp',
    },
  });

  await prisma.user.create({
    data: {
      clerkId: 'user_dev_owner', // replace with your real Clerk user ID
      email: 'owner@acme.com',
      name: 'Dev Owner',
      role: Role.OWNER,
      organisationId: org.id,
    },
  });

  const ds = await prisma.dataSource.create({
    data: {
      organisationId: org.id,
      name: 'Acme HRIS Export',
      kind: DataSourceKind.CSV,
      status: DataSourceStatus.ACTIVE,
    },
  });

  // ── Employees ─────────────────────────────────────────────────────────────

  const employees = await Promise.all(
    Array.from({ length: EMP_COUNT }, (_, i) => {
      const department = DEPARTMENTS[DEPT_WEIGHTS[i % DEPT_WEIGHTS.length]];
      const location = LOCATIONS[LOCATION_WEIGHTS[i % LOCATION_WEIGHTS.length]];
      const level = LEVELS[LEVEL_WEIGHTS[i % LEVEL_WEIGHTS.length]];
      const employmentType = EMPLOYMENT_TYPES[EMPLOYMENT_TYPE_WEIGHTS[i % EMPLOYMENT_TYPE_WEIGHTS.length]];
      const firstName = FIRST_NAMES[i % FIRST_NAMES.length];
      const lastName = LAST_NAMES[(i * 7) % LAST_NAMES.length];
      const fullName = `${firstName} ${lastName}`;
      const jobTitle = TITLES[department][level];

      const isDeparted = DEPARTURE_INDICES.has(i);
      const startDate = dateMonthsAgo(startMonthsAgoFor(i), 1 + ((i * 9) % 27));
      const endDate = isDeparted ? dateDaysAgo(20 + (i % 4) * 15) : null;

      return prisma.employee.create({
        data: {
          externalId: `EMP-${String(i + 1).padStart(4, '0')}`,
          organisationId: org.id,
          dataSourceId: ds.id,
          fullName,
          email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}.${i + 1}@acme.com`,
          department,
          jobTitle,
          level,
          employmentType,
          status: isDeparted ? EmployeeStatus.INACTIVE : EmployeeStatus.ACTIVE,
          startDate,
          endDate,
          location,
        },
      });
    }),
  );

  // ── Pipeline roles ────────────────────────────────────────────────────────

  const roles = [];
  for (const def of ROLE_DEFS) {
    const hiringManager = employees.find((e) => e.department === def.department) ?? employees[0];
    const role = await prisma.pipelineRole.create({
      data: {
        externalId: def.externalId,
        organisationId: org.id,
        dataSourceId: ds.id,
        title: def.title,
        department: def.department,
        hiringManagerId: hiringManager.id,
        status: def.status,
        openedAt: dateDaysAgo(def.openedAtDaysAgo),
        filledAt: def.filledAtDaysAgo !== undefined ? dateDaysAgo(def.filledAtDaysAgo) : null,
      },
    });
    roles.push(role);
  }

  // ── Applications ──────────────────────────────────────────────────────────

  const applications = [];
  for (let i = 0; i < APPLICATION_DEFS.length; i++) {
    const def = APPLICATION_DEFS[i];
    const candidateName = CANDIDATE_NAMES[i % CANDIDATE_NAMES.length];
    const application = await prisma.application.create({
      data: {
        externalId: `APP-${String(i + 1).padStart(3, '0')}`,
        pipelineRoleId: roles[def.roleIndex].id,
        candidateName,
        candidateEmail: `${candidateName.toLowerCase().replace(/\s+/g, '.')}@example.com`,
        stage: def.stage,
        status: def.status,
        appliedAt: dateDaysAgo(def.appliedAtDaysAgo),
        hiredAt: def.hiredAtDaysAgo !== undefined ? dateDaysAgo(def.hiredAtDaysAgo) : null,
        rejectedAt: def.rejectedAtDaysAgo !== undefined ? dateDaysAgo(def.rejectedAtDaysAgo) : null,
        source: SOURCES[i % SOURCES.length],
      },
    });
    applications.push(application);
  }

  // ── Offers ────────────────────────────────────────────────────────────────

  const offers = await Promise.all(
    OFFER_DEFS.map((def) =>
      prisma.offer.create({
        data: {
          applicationId: applications[def.applicationIndex].id,
          organisationId: org.id,
          status: def.status,
          baseSalary: def.baseSalary,
          currency: 'USD',
          extendedAt: dateDaysAgo(def.extendedAtDaysAgo),
          respondedBy: def.respondedByDaysAgo !== undefined ? dateDaysAgo(def.respondedByDaysAgo) : null,
        },
      }),
    ),
  );

  console.log('Seed complete ✓');
  console.log(`  Organisation  : ${org.id} (${org.slug})`);
  console.log(`  DataSource    : ${ds.id}`);
  console.log(`  Employees     : ${employees.length}`);
  console.log(`  PipelineRoles : ${roles.length}`);
  console.log(`  Applications  : ${applications.length}`);
  console.log(`  Offers        : ${offers.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
