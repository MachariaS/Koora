import type { ActivationStep, PrismaClient } from '@prisma/client';

/**
 * Records the first time an organisation reaches an activation step (F1.7). Later calls for the
 * same step are ignored by the (organisationId, step) unique key, so call it every time the step
 * happens. It never throws: tracking must not break the request or job that triggered it.
 */
export async function recordActivation(
  prisma: PrismaClient,
  organisationId: string,
  step: ActivationStep,
  occurredAt: Date = new Date(),
): Promise<void> {
  try {
    await prisma.activationEvent.createMany({
      data: [{ organisationId, step, occurredAt }],
      skipDuplicates: true,
    });
  } catch (err) {
    console.warn(`[activation] could not record ${step} for org=${organisationId}:`, err instanceof Error ? err.message : err);
  }
}
