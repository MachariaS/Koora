'use client';

import type { MouseEvent as ReactMouseEvent } from 'react';
import { filterValueLabel } from '@/lib/widgets/query';

/** Filters the dashboard by one part of a chart; `add` joins it to the parts already chosen. */
export type SelectPart = (label: string, add: boolean) => void;

export interface ChartSelection {
  /** The parts the dashboard is filtered to. The others are faded. */
  selected?: string[];
  /** Left out where charts cannot be clicked: edit mode, previews and static copies. */
  onSelect?: SelectPart;
  /** Opens the menu for one part, at a place on the screen (D3.2). */
  onMenu?: OpenMenu;
  /** Explains one part at once, where a plain click has nothing else to do. */
  onExplain?: (label: string) => void;
}

export type OpenMenu = (label: string, x: number, y: number) => void;

/** A right-click, a long press or the menu key on one part drawn as HTML. */
export function partMenu(onMenu: OpenMenu | undefined, label: string) {
  if (!onMenu) return undefined;
  return (e: ReactMouseEvent) => {
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    // The menu key has no pointer position.
    onMenu(label, e.clientX || box.left, e.clientY || box.bottom);
  };
}

/**
 * Keeps the browser's own menu shut over a Recharts chart. Recharts calls its
 * handlers a frame late, when it is too late to prevent it there.
 */
export function noBrowserMenu(onMenu: OpenMenu | undefined) {
  return onMenu && ((e: ReactMouseEvent) => e.preventDefault());
}

/** The same for a Recharts chart: anywhere in a part's column counts. Its container needs noBrowserMenu. */
export function chartMenu(onMenu: OpenMenu | undefined) {
  if (!onMenu) return undefined;
  return (state: { activeLabel?: string | number }, event: unknown) => {
    const e = event as ReactMouseEvent;
    if (state?.activeLabel === undefined) return;
    onMenu(String(state.activeLabel), e.clientX, e.clientY);
  };
}

/** Says in a chart's tooltip how to explain the part under the pointer. */
export function ExplainHint({ onMenu, onExplain }: Pick<ChartSelection, 'onMenu' | 'onExplain'>) {
  if (!onMenu) return null;
  return <p className="mt-1 text-[10px] text-neutral-500">{onExplain ? 'Click to explain' : 'Right-click to explain'}</p>;
}

export const addsToSelection = (e: { ctrlKey?: boolean; metaKey?: boolean } | undefined): boolean => Boolean(e?.ctrlKey || e?.metaKey);

/** How strongly to draw each part. Nothing fades unless a chosen part is on screen. */
export function partOpacity(labels: string[], selected: string[] = []): (label: string) => number {
  const active = selected.some((s) => labels.includes(s));
  return (label) => (active && !selected.includes(label) ? 0.28 : 1);
}

/** A Recharts chart-level click: anywhere in a part's row or column counts, so short bars are easy to hit. */
export function chartClick(onSelect: SelectPart | undefined, onExplain?: (label: string) => void) {
  if (!onSelect && !onExplain) return undefined;
  return (state: { activeLabel?: string | number }, event: unknown) => {
    if (state?.activeLabel === undefined) return;
    const label = String(state.activeLabel);
    if (onSelect) onSelect(label, addsToSelection(event as ReactMouseEvent));
    else onExplain?.(label);
  };
}

/**
 * The same choice for keyboard and screen reader users, whom a drawn chart
 * shuts out: hidden until one of its buttons has focus.
 */
export function KeyboardParts({ labels, selected = [], onSelect }: { labels: string[] } & ChartSelection) {
  if (!onSelect || !labels.length) return null;
  return (
    <div
      role="group"
      aria-label="Filter the dashboard by"
      className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:inset-x-3 focus-within:bottom-3 focus-within:z-10 focus-within:flex focus-within:max-h-28 focus-within:flex-wrap focus-within:gap-1.5 focus-within:overflow-y-auto focus-within:rounded-xl focus-within:border focus-within:border-neutral-700 focus-within:bg-neutral-900 focus-within:p-2"
    >
      {labels.map((label) => (
        <button
          key={label}
          type="button"
          aria-pressed={selected.includes(label)}
          onClick={(e) => onSelect(label, addsToSelection(e))}
          className="rounded-lg border border-neutral-700 px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:ring-2 focus:ring-teal-500 aria-pressed:border-teal-500 aria-pressed:text-teal-300"
        >
          {filterValueLabel(label)}
        </button>
      ))}
    </div>
  );
}
