'use client';

// Hands the organisation's date order and time zone to every page (K17).

import { createContext, useContext, useMemo } from 'react';
import { DEFAULT_DATE_PREFS, formatDate, formatDateTime, formatDay, type DatePrefs, type DateStyle } from '@/lib/dates';

const DatePrefsContext = createContext<DatePrefs>(DEFAULT_DATE_PREFS);

export function DatePrefsProvider({ prefs, children }: { prefs: DatePrefs; children: React.ReactNode }) {
  return <DatePrefsContext.Provider value={prefs}>{children}</DatePrefsContext.Provider>;
}

type Input = Date | string | number;

/** Formatters bound to the organisation's settings. */
export function useDates() {
  const prefs = useContext(DatePrefsContext);
  return useMemo(
    () => ({
      prefs,
      date: (value: Input, style?: DateStyle) => formatDate(value, prefs, style),
      dateTime: (value: Input, style?: DateStyle) => formatDateTime(value, prefs, style),
      day: (value: Input, style?: DateStyle) => formatDay(value, prefs, style),
    }),
    [prefs],
  );
}
