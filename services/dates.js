// Strict date / month validation for /api request fields. Routes check these
// before calling the Python engine so a bad value is a 400, not a 500.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
// Year bounds keep date arithmetic inside four-digit years: stepping past
// 9999-12-31 yields "+010000-…", which made the month loop run forever.
const MIN_YEAR = 1500;
const MAX_YEAR = 2200;
const yearInRange = y => y >= MIN_YEAR && y <= MAX_YEAR;
const TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2})T/;

// "YYYY-MM-DD" that names a real calendar date in the supported years
// (rejects 2026-02-30, 2026-13-45, 9999-12-31).
function isValidDate(s) {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!yearInRange(y)) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// "YYYY-MM" with month 01-12, in the supported years.
function isValidMonth(s) {
  const m = typeof s === 'string' && MONTH_RE.exec(s);
  return Boolean(m) && yearInRange(Number(m[1]));
}

/**
 * Normalize a transitDate to "YYYY-MM-DD", or return null if it is invalid.
 * Accepts a plain date, or an ISO timestamp (e.g. "2026-05-17T10:00:00Z")
 * whose date part is a real date; a timestamp resolves to its UTC date, as
 * the routes' previous `new Date(x).toISOString()` parsing did.
 */
function toDateString(s) {
  if (isValidDate(s)) return s;
  if (typeof s !== 'string') return null;
  const m = TIMESTAMP_RE.exec(s);
  if (!m || !isValidDate(m[1])) return null;
  const t = new Date(s);
  if (Number.isNaN(t.getTime())) return null;
  const out = t.toISOString().substring(0, 10);
  return isValidDate(out) ? out : null;
}

module.exports = { isValidDate, isValidMonth, toDateString };
