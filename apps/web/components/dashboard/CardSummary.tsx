'use client';

import { useEffect, useState } from 'react';
import type { MetricField } from '@koora/analytics';
import type { ChangeItem } from '@koora/agent/layout';
import { cardAfter, cardSummary, changeSummary } from '@/lib/widgets/cardSummary';
import { CLIENT_METRIC_FIELDS } from '@/lib/widgets/metricFieldOptions';

/** Every field's label: the built-in ones, then the organisation's own once they load. */
export function useFieldLabels(): Record<string, MetricField> {
  const [fields, setFields] = useState(CLIENT_METRIC_FIELDS);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/metric-fields', { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<{ fields: Record<string, MetricField> }>) : null))
      .then((data) => data && setFields({ ...CLIENT_METRIC_FIELDS, ...data.fields }))
      .catch(() => {
        // Without them the summary shows the field's key instead of its name.
      });
    return () => controller.abort();
  }, []);
  return fields;
}

/** What a proposed custom card measures (D3.1), line by line, with what each line said before. */
export function CardSummary({ item, fields }: { item: ChangeItem; fields: Record<string, MetricField> }) {
  const card = cardAfter(item);
  if (card?.widgetType !== 'custom-card') return null;
  const lines =
    item.kind === 'update' && item.before.widgetType === 'custom-card'
      ? changeSummary(item.before.config, card.config, fields)
      : cardSummary(card.config, fields);
  return (
    <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
      {lines.map((line) => (
        <div key={line.label} className="contents">
          <dt className="text-neutral-500">{line.label}</dt>
          <dd className="break-words text-neutral-300">
            {line.value}
            {line.before !== undefined && <span className="text-amber-300/80"> (was {line.before})</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
