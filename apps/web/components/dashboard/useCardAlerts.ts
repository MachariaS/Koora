'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { call, message } from '@/components/reports/shared';
import type { WidgetInstance } from '@/lib/widgets/registry';

/** Whether a card can raise alerts (A1), and whether the person looking at it muted them. */
export type CardAlerts = 'on' | 'muted' | 'never';

/**
 * The alert state of every card on a dashboard, asked for once and again when
 * a card starts to measure something else. Muting goes by what a card shows,
 * so muting one can mute others: they are all asked for again after it.
 */
export function useCardAlerts(widgets: WidgetInstance[], active: boolean) {
  const [states, setStates] = useState<Record<string, CardAlerts>>({});
  const [error, setError] = useState<string | null>(null);

  // Only what a card measures: moving or restyling one asks for nothing.
  const cards = useMemo(
    () => (active ? JSON.stringify(widgets.map(({ id, widgetType, config: { metricKey, metricConfig, breakdownBy } }) => ({ id, widgetType, config: { metricKey, metricConfig, breakdownBy } }))) : ''),
    [widgets, active],
  );
  const load = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch('/api/alerts/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: `{"cards":${cards}}`, signal });
    if (!res.ok) return;
    const body = (await res.json()) as { states: Record<string, CardAlerts> };
    if (!signal?.aborted) setStates(body.states);
  }, [cards]);

  useEffect(() => {
    if (!cards || cards === '[]') return;
    const controller = new AbortController();
    // Without an answer the cards work as ever, only without this button.
    load(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [cards, load]);

  const mute = useCallback(async ({ id, widgetType, config }: WidgetInstance, muted: boolean) => {
    setError(null);
    setStates((s) => ({ ...s, [id]: muted ? 'muted' : 'on' }));
    try {
      await call('/api/alerts/mutes', 'POST', { card: { widgetType, config }, muted });
      await load().catch(() => {});
    } catch (err) {
      setStates((s) => ({ ...s, [id]: muted ? 'on' : 'muted' }));
      setError(message(err));
    }
  }, [load]);

  return { states, error, mute };
}
