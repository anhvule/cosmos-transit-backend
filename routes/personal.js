/**
 * The owner's personal routes: journal, self-backtest and daily brief.
 *
 * LOCAL ONLY. They serve private data with no authentication, so server.js
 * mounts them only on the owner's machine, ahead of cors() and the public rate
 * limit (see personalRoutesEnabled there). Nothing here may log profile or
 * journal data. Setup: docs/personal-journal.md.
 *
 * POST /api/personal/journal            body: { date?, ratings, hoursSlept, notableEvent, notBlind? }
 * GET  /api/personal/journal            all entries, oldest first
 * GET  /api/personal/self-backtest      verdict per weights version
 * GET  /api/personal/daily-brief?date=  one day; scores only once its entry is saved
 */
const express = require('express');
const { isValidDate } = require('../services/dates');
const { createJournalService, parseEntry, duplicate, SCORE_KEYS } = require('../services/journal');
const { loadOwnerProfile, dateInTimezone } = require('../services/owner-profile');
const { buildBrief } = require('../services/daily-brief');
const { selfBacktest } = require('../services/self-backtest');
const { weightsVersion } = require('../services/scoring-version');

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// Stops DNS rebinding: a web page can point its own hostname at 127.0.0.1, but
// the browser still sends that hostname. Reads the raw header, because
// req.hostname follows X-Forwarded-Host when a proxy is trusted.
function requireLocalHost(req, res, next) {
  if (LOCAL_HOST_RE.test(req.headers.host || '')) return next();
  res.status(403).json({ error: 'Personal routes only answer to localhost' });
}

const STATUS_BY_CODE = { INVALID_INPUT: 400, DUPLICATE_ENTRY: 409, OWNER_PROFILE: 503 };

// Express recognises an error handler by its four parameters.
function handleError(err, req, res, next) {
  if (STATUS_BY_CODE[err.code]) {
    return res.status(STATUS_BY_CODE[err.code]).json({ error: err.message });
  }
  if (err.status >= 400 && err.status < 500) {
    // Body-parser failure; its message can quote the body.
    return res.status(err.status).json({ error: 'Request body could not be read as JSON' });
  }
  // Only the kind of error: a message could carry private data.
  console.error('Personal route error:', err.code || err.name);
  res.status(500).json({ error: err.publicMessage || 'Personal request failed. Please try again later.' });
}

/** That day's five predicted scores; throws unless all five are numbers. */
async function predictScores(computeMonth, profile, date) {
  try {
    const { days } = await computeMonth(profile, date.substring(0, 7));
    const day = days.find(d => d.date === date);
    const scores = Object.fromEntries(SCORE_KEYS.map(k => [k, day[k]]));
    if (!Object.values(scores).every(Number.isFinite)) throw new Error('Incomplete scores');
    return scores;
  } catch (e) {
    e.publicMessage = 'Could not compute the scores for this date, so the entry was not saved.';
    throw e;
  }
}

/** Build the router. `deps` lets tests replace the clock, storage and engine. */
function createPersonalRouter(deps = {}) {
  const {
    now = () => new Date(),
    loadProfile = loadOwnerProfile,
    journal = createJournalService(require('../db/journal').openJournalDb()),
    computeMonth = require('../services/mind-energy').computeMonth,
    getReport = require('../services/astrology_kerykeion_bridge').getNatalTransitsAndReport,
    computeMarketSignal = require('../services/market-signal').computeMarketSignal,
  } = deps;
  const today = profile => dateInTimezone(now(), profile.homeTimezone);

  const router = express.Router();
  router.use(requireLocalHost);
  router.use(express.json());

  router.post('/journal', async (req, res) => {
    const profile = loadProfile();
    const entry = parseEntry(req.body, today(profile));
    if (journal.get(entry.date)) throw duplicate();
    const scores = await predictScores(computeMonth, profile, entry.date);
    res.status(201).json(journal.save(entry, scores, weightsVersion()));
  });

  router.get('/journal', (req, res) => {
    res.json(journal.list());
  });

  router.get('/self-backtest', (req, res) => {
    res.json(selfBacktest(journal.list(), weightsVersion()));
  });

  router.get('/daily-brief', async (req, res) => {
    const profile = loadProfile();
    const { date = today(profile) } = req.query;
    if (!isValidDate(date)) {
      return res.status(400).json({ error: 'date must be a valid date in YYYY-MM-DD format' });
    }
    const brief = await buildBrief(profile, date, { getReport, computeMarketSignal });
    const entry = journal.get(date);
    res.json({ ...brief, scores: entry ? entry.scores : null, scoresHidden: !entry });
  });

  // End here: falling through would reach cors(), which answers preflights.
  router.use((req, res) => res.status(404).json({ error: 'Not found' }));
  router.use(handleError);
  return router;
}

module.exports = { createPersonalRouter };
