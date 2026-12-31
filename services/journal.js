/**
 * Journal service: the owner's daily entries and the scores predicted for the
 * same days. One entry per date and no edits, because a day's scores become
 * visible as soon as its entry is saved. Entries go in date order, because
 * neighbouring days score alike: a later day's scores would spoil an earlier one.
 *
 * Built around a `better-sqlite3` handle so tests can inject an in-memory DB.
 */

const { isValidDate } = require('./dates');

const SCORE_KEYS = ['overthinking', 'vitality', 'focus', 'irritability', 'steadiness'];
const MAX_DAYS_LATE = 2;
const ENTRY_FIELDS = ['date', 'ratings', 'hoursSlept', 'notableEvent', 'notBlind'];

const columns = prefix => SCORE_KEYS.map(k => `${prefix}_${k}`);
const RATING_COLUMNS = columns('rating');
const SCORE_COLUMNS = columns('score');

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS journal_entries (
    date TEXT PRIMARY KEY,
    ${RATING_COLUMNS.map(c => `${c} INTEGER NOT NULL`).join(',\n    ')},
    hours_slept REAL NOT NULL,
    notable_event INTEGER NOT NULL,
    not_blind INTEGER NOT NULL,
    ${SCORE_COLUMNS.map(c => `${c} REAL NOT NULL`).join(',\n    ')},
    weights_version TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`;

function journalError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
const invalid = message => journalError('INVALID_INPUT', message);
const duplicate = () => journalError('DUPLICATE_ENTRY', 'An entry for this date already exists and cannot be changed');

const laterEntryExists = () => journalError('LATER_ENTRY',
  'A later day already has an entry, so its scores have been shown and this date can no longer be entered');

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const dayNumber = date => Date.parse(`${date}T00:00:00Z`) / 86400000;

/**
 * Validate a request body against the entry rules. Throws INVALID_INPUT with a
 * message that names fields but never repeats values.
 *
 * @param {Object} body
 * @param {string} today "YYYY-MM-DD" in the owner's home timezone
 */
function parseEntry(body, today) {
  if (!isPlainObject(body)) throw invalid('Request body must be a JSON object');
  // Entries cannot be edited, so a misspelt notBlind must not pass silently.
  if (Object.keys(body).some(k => !ENTRY_FIELDS.includes(k))) {
    throw invalid(`Unknown field; allowed fields: ${ENTRY_FIELDS.join(', ')}`);
  }
  const { date = today, ratings, hoursSlept, notableEvent, notBlind = false } = body;

  if (!isValidDate(date)) throw invalid('date must be a valid date in YYYY-MM-DD format');
  if (!isPlainObject(ratings)
      || !SCORE_KEYS.every(k => Number.isInteger(ratings[k]) && ratings[k] >= 1 && ratings[k] <= 5)) {
    throw invalid(`ratings must have an integer from 1 to 5 for each of: ${SCORE_KEYS.join(', ')}`);
  }
  if (typeof hoursSlept !== 'number' || !(hoursSlept >= 0 && hoursSlept <= 24)) {
    throw invalid('hoursSlept must be a number from 0 to 24');
  }
  if (typeof notableEvent !== 'boolean') throw invalid('notableEvent must be true or false');
  if (typeof notBlind !== 'boolean') throw invalid('notBlind must be true or false');

  const daysLate = dayNumber(today) - dayNumber(date);
  if (daysLate < 0) throw invalid('date is in the future');
  if (daysLate > MAX_DAYS_LATE) throw invalid(`date is more than ${MAX_DAYS_LATE} days ago`);
  if (daysLate > 0 && notBlind) throw invalid('A late entry is only accepted if it is blind');

  return {
    date,
    ratings: Object.fromEntries(SCORE_KEYS.map(k => [k, ratings[k]])),
    hoursSlept,
    notableEvent,
    notBlind,
  };
}

function fromRow(row) {
  const pick = prefix => Object.fromEntries(SCORE_KEYS.map(k => [k, row[`${prefix}_${k}`]]));
  return {
    date: row.date,
    ratings: pick('rating'),
    hoursSlept: row.hours_slept,
    notableEvent: row.notable_event === 1,
    notBlind: row.not_blind === 1,
    scores: pick('score'),
    weightsVersion: row.weights_version,
    createdAt: row.created_at,
  };
}

/** @param {import('better-sqlite3').Database} db */
function createJournalService(db) {
  db.exec(SCHEMA_SQL);

  const insertColumns = ['date', ...RATING_COLUMNS, 'hours_slept', 'notable_event', 'not_blind',
    ...SCORE_COLUMNS, 'weights_version'];
  const insertStmt = db.prepare(
    `INSERT INTO journal_entries (${insertColumns.join(', ')})
     VALUES (${insertColumns.map(() => '?').join(', ')})`,
  );
  const getStmt = db.prepare('SELECT * FROM journal_entries WHERE date = ?');
  const listStmt = db.prepare('SELECT * FROM journal_entries ORDER BY date');

  const latestStmt = db.prepare('SELECT MAX(date) AS date FROM journal_entries');

  /** Throws DUPLICATE_ENTRY or LATER_ENTRY if `date` can no longer be entered. */
  function assertOpen(date) {
    if (getStmt.get(date)) throw duplicate();
    const latest = latestStmt.get().date;
    if (latest !== null && latest > date) throw laterEntryExists();
  }

  function get(date) {
    const row = getStmt.get(date);
    return row ? fromRow(row) : null;
  }

  /** All entries, oldest first. */
  function list() {
    return listStmt.all().map(fromRow);
  }

  /**
   * Save a parsed entry with that day's predicted scores. Checks assertOpen
   * again, because another entry may have been saved while the scores were
   * being computed. Synchronous, so nothing in this process can come between.
   */
  function save(entry, scores, weightsVersion) {
    assertOpen(entry.date);
    try {
      insertStmt.run(
        entry.date,
        ...SCORE_KEYS.map(k => entry.ratings[k]),
        entry.hoursSlept,
        entry.notableEvent ? 1 : 0,
        entry.notBlind ? 1 : 0,
        ...SCORE_KEYS.map(k => scores[k]),
        weightsVersion,
      );
    } catch (e) {
      if (e.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') throw duplicate();
      throw e;
    }
    return get(entry.date);
  }

  return { get, list, save, assertOpen };
}

module.exports = { createJournalService, parseEntry, SCORE_KEYS };
