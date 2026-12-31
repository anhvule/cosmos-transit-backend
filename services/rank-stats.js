// Pure rank statistics for the self-backtest. No I/O, no dates, no domain terms.

// Bound once: looking up the global Math in the shuffle loop is ~20x slower
// inside Jest's sandbox.
const { floor, imul } = Math;

// Absorbs floating-point noise when two correlations are mathematically equal.
const EPSILON = 1e-12;

/** 1-based ranks; tied values share the average of the ranks they span. */
function averageRanks(values) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const ranks = new Array(values.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && values[order[end + 1]] === values[order[start]]) end++;
    const rank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i++) ranks[order[i]] = rank;
    start = end + 1;
  }
  return ranks;
}

/** Ranks shifted to mean 0 and scaled to length 1, or null for a constant series. */
function unitRanks(values) {
  const ranks = averageRanks(values);
  const mean = ranks.reduce((s, r) => s + r, 0) / ranks.length;
  const centred = ranks.map(r => r - mean);
  const norm = Math.sqrt(centred.reduce((s, r) => s + r * r, 0));
  return norm > 0 ? centred.map(r => r / norm) : null;
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function unitRankPair(xs, ys) {
  if (xs.length !== ys.length) throw new Error('Series must have the same length');
  const x = unitRanks(xs);
  const y = unitRanks(ys);
  return x && y ? { x, y } : null;
}

/** Spearman rank correlation, or null when either series is constant or empty. */
function spearman(xs, ys) {
  const pair = unitRankPair(xs, ys);
  return pair && dot(pair.x, pair.y);
}

/** Small deterministic PRNG (mulberry32); returns floats in [0, 1). */
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = imul(t ^ (t >>> 15), t | 1);
    t ^= t + imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Share of `shuffles` random re-pairings of xs with ys whose Spearman
 * correlation is strictly below the observed one. Null when undefined.
 */
function shareOfShufflesBeaten(xs, ys, { shuffles, seed }) {
  const pair = unitRankPair(xs, ys);
  if (!pair) return null;
  const observed = dot(pair.x, pair.y);
  const random = seededRandom(seed);
  const y = pair.y.slice();
  let beaten = 0;
  for (let s = 0; s < shuffles; s++) {
    for (let i = y.length - 1; i > 0; i--) {
      const j = floor(random() * (i + 1));
      [y[i], y[j]] = [y[j], y[i]];
    }
    if (dot(pair.x, y) < observed - EPSILON) beaten++;
  }
  return beaten / shuffles;
}

module.exports = { EPSILON, averageRanks, spearman, seededRandom, shareOfShufflesBeaten };
