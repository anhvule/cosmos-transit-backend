const Database = require('better-sqlite3');
const path = require('path');

// The owner's private journal: local only, gitignored, never seeded.
// JOURNAL_DB_PATH overrides the location (tests use ":memory:").
function openJournalDb() {
  return new Database(process.env.JOURNAL_DB_PATH || path.join(__dirname, 'journal.db'));
}

module.exports = { openJournalDb };
