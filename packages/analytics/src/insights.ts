import { executeMetric, CUSTOM_CARD_PRESETS, type MetricConfig } from './metrics';

// ── Anomaly detection ────────────────────────────────────────────────────────
// Shared by the `/api/insights` "anomaly" mode and the worker's weekly
// anomaly-scan job. A candidate is "scannable" if it has a dateField + a
// non-"all_time" dateWindow, since that's what `executeMetric` needs to
// compute a `previous_period` comparison.

export const ANOMALY_THRESHOLD_PCT = 15;

export interface AnomalyCandidate {
  /** Stable identifier for this candidate (preset key or widget id). */
  key: string;
  label: string;
  config: MetricConfig;
}

export interface AnomalyResult {
  key: string;
  label: string;
  value: number | null;
  formattedValue: string;
  previousValue: number;
  changePercent: number;
  direction: 'up' | 'down' | 'flat';
}

function isScannable(config: MetricConfig): boolean {
  return Boolean(config.dateField && config.dateWindow && config.dateWindow !== 'all_time');
}

/**
 * Scans `CUSTOM_CARD_PRESETS` plus any caller-supplied candidates (e.g. a
 * user's saved custom cards) for metrics whose value has moved by more than
 * `thresholdPct` versus the previous period.
 */
export async function detectAnomalies(
  organisationId: string,
  extraCandidates: AnomalyCandidate[] = [],
  thresholdPct: number = ANOMALY_THRESHOLD_PCT,
): Promise<AnomalyResult[]> {
  const candidates: AnomalyCandidate[] = [];

  for (const [key, preset] of Object.entries(CUSTOM_CARD_PRESETS)) {
    if (isScannable(preset.config)) {
      candidates.push({ key, label: preset.label, config: preset.config });
    }
  }

  for (const candidate of extraCandidates) {
    if (isScannable(candidate.config)) candidates.push(candidate);
  }

  const results = await Promise.all(
    candidates.map(async ({ key, label, config }) => {
      const result = await executeMetric(organisationId, { ...config, comparison: { type: 'previous_period' } });
      return { key, label, result };
    }),
  );

  return results
    .filter(({ result }) => !result.error && result.comparison && Math.abs(result.comparison.changePercent) >= thresholdPct)
    .map(({ key, label, result }) => ({
      key,
      label,
      value: result.value,
      formattedValue: result.formattedValue,
      previousValue: result.comparison!.previousValue,
      changePercent: result.comparison!.changePercent,
      direction: result.comparison!.direction,
    }))
    .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent));
}
