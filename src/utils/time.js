/**
 * How times are shown to people: always on the campus calendar (Pacific time).
 */

/** e.g. "Mar 1, 2027, 5:00 PM Pacific". Empty string for no date. */
export function formatPacific(date) {
  if (!date) return '';
  const text = new Date(date).toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `${text} Pacific`;
}

/**
 * True only for a real calendar date written as YYYY-MM-DD, so "2027-02-30"
 * and "09/01/2027" are both refused.
 */
export function isRealIsoDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === 'string' ? value : '');
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * A calendar date with no time of day, e.g. "Sep 1, 2027". Takes "2027-09-01" or
 * the Date a Postgres DATE column arrives as (midnight UTC). It is read in UTC on
 * purpose: reading it in Pacific time would show the day before.
 */
export function formatDateOnly(date) {
  if (!date) return '';
  return new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'medium' });
}
