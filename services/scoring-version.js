// Identifies the Mind & Energy scoring that produced a stored prediction, so
// the self-backtest never mixes days scored under different weights.

const crypto = require('crypto');
const { WEIGHTS, BASE } = require('./mind-energy');

// Bump by hand when the scoring LOGIC in services/mind-energy.js changes.
// Changes to WEIGHTS or BASE are picked up by the hash.
const SCORING_VERSION = 1;

/** JSON with object keys sorted at every level, so key order never matters. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const pairs = Object.keys(value).sort()
      .map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${pairs.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** "v<SCORING_VERSION>-<hash of the weights>", e.g. "v1-3fa9c1d20b7e". */
function weightsVersion({ weights = WEIGHTS, base = BASE, scoringVersion = SCORING_VERSION } = {}) {
  const hash = crypto.createHash('sha256').update(canonicalJson({ base, weights })).digest('hex');
  return `v${scoringVersion}-${hash.slice(0, 12)}`;
}

module.exports = { SCORING_VERSION, canonicalJson, weightsVersion };
