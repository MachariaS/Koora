import type { Job } from 'bullmq';
import { prisma } from '@koora/db';
import { detectAnomalies } from '@koora/analytics';
import type { AnomalyCandidate, AnomalyResult, MetricConfig } from '@koora/analytics';

// Minimal shape of `DashboardLayout.layoutConfig` (a Prisma Json field) —
// just enough to pull out saved custom-card metric configs for scanning.
interface WidgetConfigShape {
  metricConfig?: MetricConfig;
  title?: string;
}

interface WidgetInstanceShape {
  id: string;
  config?: WidgetConfigShape;
}

interface LayoutConfigShape {
  widgets?: WidgetInstanceShape[];
}

export interface AnomalyScanResult {
  organisationsScanned: number;
  organisationsWithAnomalies: number;
}

/**
 * Weekly "Insights this week" scan: for every organisation, checks built-in
 * preset metrics plus saved custom cards with a date window for values that
 * have moved significantly versus the previous period.
 *
 * Until a notification channel (email/Slack) exists, results are surfaced as
 * structured logs — the extension point for that channel is `logAnomalies`.
 */
export async function anomalyScanProcessor(_job: Job): Promise<AnomalyScanResult> {
  const organisations = await prisma.organisation.findMany({ select: { id: true, name: true } });

  let organisationsWithAnomalies = 0;

  for (const org of organisations) {
    const layouts = await prisma.dashboardLayout.findMany({
      where: { organisationId: org.id },
      select: { layoutConfig: true },
    });

    const extraCandidates: AnomalyCandidate[] = [];
    for (const layout of layouts) {
      const widgets = (layout.layoutConfig as LayoutConfigShape | null)?.widgets ?? [];
      for (const widget of widgets) {
        const metricConfig = widget.config?.metricConfig;
        if (metricConfig) {
          extraCandidates.push({ key: widget.id, label: widget.config?.title ?? 'Custom card', config: metricConfig });
        }
      }
    }

    const anomalies = await detectAnomalies(org.id, extraCandidates);
    if (anomalies.length > 0) {
      organisationsWithAnomalies += 1;
      logAnomalies(org.id, org.name, anomalies);
    }
  }

  return { organisationsScanned: organisations.length, organisationsWithAnomalies };
}

function logAnomalies(organisationId: string, organisationName: string, anomalies: AnomalyResult[]): void {
  console.log(
    `[insights] ${organisationName} (${organisationId}): ${anomalies.length} anomal${anomalies.length === 1 ? 'y' : 'ies'} this week`,
    JSON.stringify(anomalies),
  );
}
