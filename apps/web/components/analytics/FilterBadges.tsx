import type { FilterNote } from '@koora/analytics';

/** Small labels for where a card's number does not simply follow the dashboard filters, or what it covers. */
export function FilterBadges({ notes }: { notes: FilterNote[] }) {
  if (notes.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {notes.map((n) => (
        <span
          key={n.badge}
          title={n.detail}
          className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            n.info ? 'border-neutral-700 bg-neutral-800/60 text-neutral-400' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
          }`}
        >
          {n.badge}
          <span className="sr-only">. {n.detail}</span>
        </span>
      ))}
    </span>
  );
}
