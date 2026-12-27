import { memberOfOrganisation, prisma } from '@koora/db';
import { createRedactor, type Redactor } from '@platform/ai';

/**
 * Builds a redactor that knows every person name in the organisation
 * (employees, candidates and Koora users), so free text a user types into the
 * copilot or a metric filter has those names swapped for tokens before it
 * reaches an AI provider (F1.5).
 */
export async function createOrgRedactor(organisationId: string): Promise<Redactor> {
  const [employees, applications, users] = await Promise.all([
    prisma.employee.findMany({
      where: { organisationId },
      select: { fullName: true },
      distinct: ['fullName'],
    }),
    prisma.application.findMany({
      // An application imported from a list of IDs has no name (K3).
      where: { pipelineRole: { organisationId }, candidateName: { not: null } },
      select: { candidateName: true },
      distinct: ['candidateName'],
    }),
    prisma.user.findMany({
      where: memberOfOrganisation(organisationId),
      select: { name: true },
    }),
  ]);

  return createRedactor({
    names: [
      ...employees.map((e) => e.fullName),
      ...applications.flatMap((a) => (a.candidateName ? [a.candidateName] : [])),
      ...users.map((u) => u.name),
    ],
  });
}
