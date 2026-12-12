import type { ActivationStep, prisma as db } from '@koora/db';

/** Activation funnel (F1.7), in the order a new organisation goes through it. */
export const ACTIVATION_STEPS: { step: ActivationStep; label: string }[] = [
  { step: 'SIGNED_UP', label: 'Signed up' },
  { step: 'SOURCE_CONNECTED', label: 'Connected a source' },
  { step: 'IMPORT_COMPLETED', label: 'Completed an import' },
  { step: 'DASHBOARD_VIEWED', label: 'Viewed a dashboard with data' },
];

export interface OrgActivation {
  organisationId: string;
  name: string;
  /** When the organisation first reached each step. */
  reached: Partial<Record<ActivationStep, Date>>;
}

export interface FunnelStep {
  step: ActivationStep;
  label: string;
  /** Organisations that reached this step and every step before it. */
  reached: number;
  /** Share of the previous step's organisations that went on to this one; null for the first step. */
  conversion: number | null;
  /** Organisations that reached the previous step but not this one. */
  droppedOff: number;
  /** Median time from sign-up to this step, among organisations that reached it. */
  medianMsFromSignUp: number | null;
}

export interface ActivationSummary {
  organisations: number;
  steps: FunnelStep[];
  medianMsToFirstDashboard: number | null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function summariseActivation(orgs: OrgActivation[]): ActivationSummary {
  // Only organisations with a sign-up time are in the funnel; anything else predates tracking
  // in a way the backfill couldn't recover.
  let cohort = orgs.filter((o) => o.reached.SIGNED_UP);
  const steps: FunnelStep[] = [];

  for (const [i, { step, label }] of ACTIVATION_STEPS.entries()) {
    const before = cohort.length;
    cohort = cohort.filter((o) => o.reached[step]);
    const durations = cohort.map((o) => o.reached[step]!.getTime() - o.reached.SIGNED_UP!.getTime());
    steps.push({
      step,
      label,
      reached: cohort.length,
      conversion: i === 0 ? null : before === 0 ? 0 : cohort.length / before,
      droppedOff: i === 0 ? 0 : before - cohort.length,
      medianMsFromSignUp: i === 0 ? null : median(durations),
    });
  }

  return {
    organisations: steps[0]!.reached,
    steps,
    medianMsToFirstDashboard: steps[steps.length - 1]!.medianMsFromSignUp,
  };
}

/** Every organisation's activation timestamps, newest sign-up first. Cross-organisation: admin only. */
export async function loadActivation(prisma: typeof db): Promise<OrgActivation[]> {
  const orgs = await prisma.organisation.findMany({
    select: {
      id: true,
      name: true,
      createdAt: true,
      activationEvents: { select: { step: true, occurredAt: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return orgs.map((o) => ({
    organisationId: o.id,
    name: o.name,
    reached: Object.fromEntries(o.activationEvents.map((e) => [e.step, e.occurredAt])),
  }));
}

/**
 * Platform admins are listed by email in PLATFORM_ADMIN_EMAILS (comma-separated). Emails come
 * from Clerk, which verifies them, so an email match is enough.
 */
export function isPlatformAdmin(email: string | null | undefined, list = process.env.PLATFORM_ADMIN_EMAILS): boolean {
  if (!email || !list) return false;
  const admins = list.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return admins.includes(email.trim().toLowerCase());
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const minutes = ms / 60_000;
  if (minutes < 1) return 'under a minute';
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}
