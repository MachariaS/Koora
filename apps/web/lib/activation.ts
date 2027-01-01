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
  /** Organisations whose time to a first dashboard is known. */
  timed: number;
  /** How many of those got there within FIRST_DASHBOARD_TARGET_MS. */
  withinTarget: number;
}

/** The aim: a first dashboard within 10 minutes of signing up (F6). */
export const FIRST_DASHBOARD_TARGET_MS = 10 * 60_000;

/** Dashboard views were first recorded on 12 Dec 2026. For an organisation older than that, the first view on record is not its first. */
const VIEWS_RECORDED_FROM = new Date('2026-12-13T00:00:00Z');

/** Time from sign-up to the first dashboard with the organisation's own data. Null until then, and when it is not known. */
export function msToFirstDashboard(reached: OrgActivation['reached']): number | null {
  const { SIGNED_UP: from, DASHBOARD_VIEWED: to } = reached;
  return from && to && from >= VIEWS_RECORDED_FROM ? to.getTime() - from.getTime() : null;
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
  let times: number[] = [];

  for (const [i, { step, label }] of ACTIVATION_STEPS.entries()) {
    const before = cohort.length;
    cohort = cohort.filter((o) => o.reached[step]);
    times = cohort.flatMap((o) => {
      const ms = step === 'DASHBOARD_VIEWED' ? msToFirstDashboard(o.reached) : o.reached[step]!.getTime() - o.reached.SIGNED_UP!.getTime();
      return ms === null ? [] : [ms];
    });
    steps.push({
      step,
      label,
      reached: cohort.length,
      conversion: i === 0 ? null : before === 0 ? 0 : cohort.length / before,
      droppedOff: i === 0 ? 0 : before - cohort.length,
      medianMsFromSignUp: i === 0 ? null : median(times),
    });
  }

  return {
    organisations: steps[0]!.reached,
    steps,
    medianMsToFirstDashboard: steps[steps.length - 1]!.medianMsFromSignUp,
    timed: times.length,
    withinTarget: times.filter((ms) => ms <= FIRST_DASHBOARD_TARGET_MS).length,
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

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const minutes = ms / 60_000;
  if (minutes < 1) return 'under a minute';
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}
