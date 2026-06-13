import {
  PrismaClient,
  Role,
  DataSourceKind,
  DataSourceStatus,
  EmployeeStatus,
  EmploymentType,
  PipelineRoleStatus,
} from '@prisma/client';

const prisma = new PrismaClient();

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

  const employees = await Promise.all(
    [
      {
        fullName: 'Alice Kamau',
        email: 'alice@acme.com',
        jobTitle: 'Engineering Manager',
        department: 'Engineering',
        employmentType: EmploymentType.FULL_TIME,
      },
      {
        fullName: 'Bob Omondi',
        email: 'bob@acme.com',
        jobTitle: 'Software Engineer',
        department: 'Engineering',
        employmentType: EmploymentType.FULL_TIME,
      },
      {
        fullName: 'Carol Njeri',
        email: 'carol@acme.com',
        jobTitle: 'HR Business Partner',
        department: 'People',
        employmentType: EmploymentType.FULL_TIME,
      },
    ].map((e, i) =>
      prisma.employee.create({
        data: {
          ...e,
          externalId: `EMP-00${i + 1}`,
          organisationId: org.id,
          dataSourceId: ds.id,
          status: EmployeeStatus.ACTIVE,
          startDate: new Date('2023-01-15'),
        },
      }),
    ),
  );

  const role = await prisma.pipelineRole.create({
    data: {
      externalId: 'REQ-001',
      organisationId: org.id,
      dataSourceId: ds.id,
      title: 'Senior Software Engineer',
      department: 'Engineering',
      hiringManagerId: employees[0].id,
      status: PipelineRoleStatus.OPEN,
      openedAt: new Date('2024-03-01'),
    },
  });

  await prisma.application.create({
    data: {
      externalId: 'APP-001',
      pipelineRoleId: role.id,
      candidateName: 'David Mwangi',
      candidateEmail: 'david@example.com',
      stage: 'Final Interview',
      appliedAt: new Date('2024-03-15'),
      source: 'LinkedIn',
    },
  });

  console.log('Seed complete ✓');
  console.log(`  Organisation : ${org.id} (${org.slug})`);
  console.log(`  DataSource   : ${ds.id}`);
  console.log(`  Employees    : ${employees.length}`);
  console.log(`  PipelineRole : ${role.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
