// Date helpers. All dates are handled as UTC calendar days (YYYY-MM-DD) so results
// do not depend on the server's time zone.

const DAY_MS = 24 * 60 * 60 * 1000;

export function toDay(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  // Jira returns either "2026-12-15" or "2026-12-10T09:12:33.000+0000".
  return String(value).slice(0, 10);
}

function dayToUtc(day) {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Calendar days from `from` to `to` (positive when `to` is later). */
export function calendarDaysBetween(from, to) {
  return Math.round((dayToUtc(toDay(to)) - dayToUtc(toDay(from))) / DAY_MS);
}

/**
 * Working days (Mon-Fri) strictly after `from` up to and including `to`.
 * Returns 0 when `to` is on or before `from`.
 */
export function workingDaysBetween(from, to) {
  let start = dayToUtc(toDay(from));
  const end = dayToUtc(toDay(to));
  if (end <= start) return 0;
  let count = 0;
  for (let t = start + DAY_MS; t <= end; t += DAY_MS) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}
