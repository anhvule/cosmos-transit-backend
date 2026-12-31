// The single owner profile behind the personal routes: birth details plus the
// home timezone that decides where one day ends and the next begins. Errors
// name the bad fields but never repeat their values.

const fs = require('fs');
const path = require('path');
const { isValidDate } = require('./dates');

const DEFAULT_PATH = path.join(__dirname, '..', 'db', 'owner-profile.json');

class OwnerProfileError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OwnerProfileError';
    this.code = 'OWNER_PROFILE';
  }
}

function isIanaTimezone(tz) {
  // Intl also accepts bare offsets such as "+07:00", which are not IANA names.
  if (typeof tz !== 'string' || !/^[A-Za-z]/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (_) {
    return false;
  }
}

const within = (v, limit) => typeof v === 'number' && Math.abs(v) <= limit;

const FIELD_CHECKS = {
  name: v => typeof v === 'string' && v.trim() !== '',
  birthDate: isValidDate,
  birthTime: v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  latitude: v => within(v, 90),
  longitude: v => within(v, 180),
  timezone: isIanaTimezone,
  homeTimezone: isIanaTimezone,
};

/** Read and validate the profile. Read per request, so edits need no restart. */
function loadOwnerProfile(file = process.env.OWNER_PROFILE_PATH || DEFAULT_PATH) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    throw new OwnerProfileError('Owner profile not found. See docs/personal-journal.md.');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    // JSON.parse messages quote the file's content: drop them.
    throw new OwnerProfileError('Owner profile is not valid JSON. See docs/personal-journal.md.');
  }
  const profile = raw !== null && typeof raw === 'object' ? raw : {};
  const bad = Object.keys(FIELD_CHECKS).filter(k => !FIELD_CHECKS[k](profile[k]));
  if (bad.length) {
    throw new OwnerProfileError(
      `Owner profile has missing or invalid fields: ${bad.join(', ')}. See docs/personal-journal.md.`,
    );
  }
  return Object.fromEntries(Object.keys(FIELD_CHECKS).map(k => [k, profile[k]]));
}

/** The calendar date of the instant `now` in `timeZone`, as "YYYY-MM-DD". */
function dateInTimezone(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = type => parts.find(p => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

module.exports = { loadOwnerProfile, dateInTimezone, OwnerProfileError };
