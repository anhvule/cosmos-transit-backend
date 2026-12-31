/**
 * Self-backtest: do the predicted Mind & Energy scores track the owner's own
 * blind ratings? The pass rule below was fixed before any entry existed; do
 * not tune it against collected data. Each weights version is judged once, on
 * its first 60 blind entries, so waiting for a lucky day cannot earn a pass.
 */

const { EPSILON, spearman, shareOfShufflesBeaten } = require('./rank-stats');
const { SCORE_KEYS } = require('./journal');

const RULE = Object.freeze({
  blindEntriesJudged: 60,
  minCorrelation: 0.2,
  minShareOfShufflesBeaten: 0.95,
  shuffles: 10000,
});
const SHUFFLE_SEED = 20261231;
const MIN_HOURS_SLEPT = 6;

const seriesFor = (entries, key) => [
  entries.map(e => e.scores[key]),
  entries.map(e => e.ratings[key]),
];

function judgeScore(entries, key) {
  const [predicted, rated] = seriesFor(entries, key);
  const correlation = spearman(predicted, rated);
  if (correlation == null) return { correlation: null, shareOfShufflesBeaten: null, pass: false };
  const share = shareOfShufflesBeaten(predicted, rated, { shuffles: RULE.shuffles, seed: SHUFFLE_SEED });
  return {
    correlation,
    shareOfShufflesBeaten: share,
    pass: correlation >= RULE.minCorrelation - EPSILON && share >= RULE.minShareOfShufflesBeaten,
  };
}

const perScore = fn => Object.fromEntries(SCORE_KEYS.map(key => [key, fn(key)]));

function contextCut(entries) {
  return {
    n: entries.length,
    correlations: perScore(key => spearman(...seriesFor(entries, key))),
  };
}

function reportVersion(weightsVersion, blindEntries, currentVersion) {
  const head = {
    weightsVersion,
    current: weightsVersion === currentVersion,
    blindEntries: blindEntries.length,
  };
  // Until then, say nothing about how the scores are doing.
  if (blindEntries.length < RULE.blindEntriesJudged) return { ...head, status: 'collecting' };
  const judged = blindEntries.slice(0, RULE.blindEntriesJudged);
  return {
    ...head,
    status: 'complete',
    judgedFrom: judged[0].date,
    judgedTo: judged[judged.length - 1].date,
    scores: perScore(key => judgeScore(judged, key)),
    // Reported for context only; they never change `pass`.
    contextCuts: {
      sleptAtLeast6Hours: contextCut(judged.filter(e => e.hoursSlept >= MIN_HOURS_SLEPT)),
      noNotableEvent: contextCut(judged.filter(e => !e.notableEvent)),
    },
  };
}

/**
 * @param {Array} entries         journal entries, oldest first
 * @param {string} currentVersion weights version in use now (always reported)
 */
function selfBacktest(entries, currentVersion) {
  const byVersion = new Map([[currentVersion, []]]);
  for (const e of entries) {
    if (!byVersion.has(e.weightsVersion)) byVersion.set(e.weightsVersion, []);
    if (!e.notBlind) byVersion.get(e.weightsVersion).push(e);
  }
  return {
    rule: RULE,
    versions: [...byVersion].map(([version, blind]) => reportVersion(version, blind, currentVersion)),
  };
}

module.exports = { selfBacktest, judgeScore, RULE };
