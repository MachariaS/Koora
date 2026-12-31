// One way to show dates and times (K17): in the organisation's date order
// (Settings → Preferences) and its time zone, so the same moment reads the
// same everywhere in Koora, whoever's browser shows it. Pure: safe in the
// browser and on the server.

export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export interface DatePrefs {
  dateFormat: DateOrder;
  timeZone: string;
}

/** The organisation defaults in the database. */
export const DEFAULT_DATE_PREFS: DatePrefs = { dateFormat: 'DMY', timeZone: 'Africa/Nairobi' };

/** numeric: 14/12/2026. medium: 14 Dec 2026. long: 14 December 2026 (each in the organisation's order). */
export type DateStyle = 'numeric' | 'medium' | 'long';

type Input = Date | string | number;

function parts(value: Input, timeZone: string, month: 'numeric' | 'short' | 'long', withTime: boolean) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
  } catch {
    zone = DEFAULT_DATE_PREFS.timeZone;
  }
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    day: month === 'numeric' ? '2-digit' : 'numeric',
    month: month === 'numeric' ? '2-digit' : month,
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}),
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out as { day: string; month: string; year: string; hour?: string; minute?: string };
}

function assemble(p: { day: string; month: string; year: string }, order: DateOrder, style: DateStyle): string {
  if (style === 'numeric') {
    if (order === 'MDY') return `${p.month}/${p.day}/${p.year}`;
    if (order === 'YMD') return `${p.year}-${p.month}-${p.day}`;
    return `${p.day}/${p.month}/${p.year}`;
  }
  if (order === 'MDY') return `${p.month} ${p.day}, ${p.year}`;
  if (order === 'YMD') return `${p.year} ${p.month} ${p.day}`;
  return `${p.day} ${p.month} ${p.year}`;
}

/** A moment as a date, in the organisation's time zone. */
export function formatDate(value: Input, prefs: DatePrefs = DEFAULT_DATE_PREFS, style: DateStyle = 'numeric'): string {
  const p = parts(value, prefs.timeZone, style === 'numeric' ? 'numeric' : style === 'medium' ? 'short' : 'long', false);
  return p ? assemble(p, prefs.dateFormat, style) : '—';
}

/** A moment as a date and 24-hour time, in the organisation's time zone. */
export function formatDateTime(value: Input, prefs: DatePrefs = DEFAULT_DATE_PREFS, style: DateStyle = 'numeric'): string {
  const p = parts(value, prefs.timeZone, style === 'numeric' ? 'numeric' : style === 'medium' ? 'short' : 'long', true);
  return p ? `${assemble(p, prefs.dateFormat, style)}, ${p.hour}:${p.minute}` : '—';
}

/**
 * A calendar date with no time, such as a start date stored as midnight UTC.
 * It is read in UTC so it never moves a day in another time zone.
 */
export function formatDay(value: Input, prefs: DatePrefs = DEFAULT_DATE_PREFS, style: DateStyle = 'numeric'): string {
  return formatDate(value, { ...prefs, timeZone: 'UTC' }, style);
}
