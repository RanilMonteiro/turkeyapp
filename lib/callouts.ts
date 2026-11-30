// Shared callout maths: hours worked, month keys and day types.
// Everything works on plain 'YYYY-MM-DD' dates and 'HH:MM' / 'HH:MM:SS' times
// (the way the callouts table stores them) so it never depends on time zones.

export function timeToMinutes(value?: string | null): number | null {
  if (!value) return null;
  const m = value.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10), min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** True when the job ran past midnight (time out earlier than time in). */
export function crossesMidnight(timeIn?: string | null, timeOut?: string | null): boolean {
  const a = timeToMinutes(timeIn), b = timeToMinutes(timeOut);
  return a !== null && b !== null && b < a;
}

/**
 * Hours worked from time in to time out, to 2 decimals.
 * 08:00 → 11:30 = 3.5.  22:00 → 02:00 = 4 (next day).  Same time = 0.
 * Returns null if either time is missing.
 */
export function calcHours(timeIn?: string | null, timeOut?: string | null): number | null {
  const a = timeToMinutes(timeIn), b = timeToMinutes(timeOut);
  if (a === null || b === null) return null;
  const mins = b >= a ? b - a : b + 24 * 60 - a;
  return Math.round((mins / 60) * 100) / 100;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

/** 3.5 → "3.50 h" */
export function fmtHours(h: number | null | undefined): string {
  return h === null || h === undefined ? '—' : `${h.toFixed(2)} h`;
}

/** 3.5 → "3h 30m" */
export function fmtHM(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—';
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
}

/** '2026-11-27' → '2026-11' */
export const monthKey = (date: string) => date.slice(0, 7);

export function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
}

export type DayType = 'weekday' | 'saturday' | 'sunday';

export function dayType(date: string): DayType {
  const d = new Date(date + 'T00:00:00').getDay();
  return d === 0 ? 'sunday' : d === 6 ? 'saturday' : 'weekday';
}

export function weekdayName(date: string): string {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-ZA', { weekday: 'short' });
}
