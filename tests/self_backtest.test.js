const { selfBacktest, judgeScore, RULE } = require('../services/self-backtest');
const { spearman, seededRandom } = require('../services/rank-stats');
const { SCORE_KEYS } = require('../services/journal');

const V = 'v1-current';
const all = fn => Object.fromEntries(SCORE_KEYS.map(k => [k, fn(k)]));

// n entries whose series for every score come from series(i) -> [predicted, rating].
function entries(n, series, extra = () => ({})) {
  return Array.from({ length: n }, (_, i) => {
    const [predicted, rating] = series(i);
    return {
      date: new Date(Date.UTC(2027, 0, 1 + i)).toISOString().substring(0, 10),
      scores: all(() => predicted), ratings: all(() => rating),
      hoursSlept: 7, notableEvent: false, notBlind: false, weightsVersion: V, ...extra(i),
    };
  });
}
const signal = i => [i % 50, 1 + Math.floor((i % 50) / 10)];
function noise(seed) {
  const random = seededRandom(seed);
  return () => [Math.floor(random() * 101), 1 + Math.floor(random() * 5)];
}
const only = report => { expect(report.versions).toHaveLength(1); return report.versions[0]; };

test('the pass rule is the one fixed before any data existed', () => {
  expect(RULE).toEqual({ blindEntriesJudged: 60, minCorrelation: 0.2, minShareOfShufflesBeaten: 0.95, shuffles: 10000 });
});

describe('collecting', () => {
  test('no entries: the current version is still listed', () => {
    expect(only(selfBacktest([], V))).toEqual({ weightsVersion: V, current: true, blindEntries: 0, status: 'collecting' });
  });

  test('59 blind entries report the count and nothing else, whatever the not-blind count', () => {
    const data = [...entries(59, signal), ...entries(40, signal, () => ({ notBlind: true }))];
    expect(only(selfBacktest(data, V))).toEqual({
      weightsVersion: V, current: true, blindEntries: 59, status: 'collecting',
    });
  });
});

describe('verdict at 60 blind entries', () => {
  test('a planted signal passes on all five scores', () => {
    const report = only(selfBacktest(entries(60, signal), V));
    expect(report).toMatchObject({ status: 'complete', blindEntries: 60 });
    expect(Object.keys(report.scores)).toEqual(SCORE_KEYS);
    for (const s of Object.values(report.scores)) {
      expect(s.pass).toBe(true);
      expect(s.correlation).toBeGreaterThan(0.9);
      expect(s.shareOfShufflesBeaten).toBe(1);
    }
  });

  test('noise fails, and failures are reported', () => {
    const report = only(selfBacktest(entries(60, noise(3)), V));
    expect(Object.keys(report.scores)).toEqual(SCORE_KEYS);
    for (const s of Object.values(report.scores)) {
      expect(s.pass).toBe(false);
      expect(Math.abs(s.correlation)).toBeLessThan(0.2);
    }
  });

  test('an inverse relationship fails', () => {
    const report = only(selfBacktest(entries(60, i => [i, 5 - Math.floor(i / 12)]), V));
    expect(report.scores.focus).toMatchObject({ pass: false, shareOfShufflesBeaten: 0 });
  });

  test('a constant rating has no correlation and fails', () => {
    const report = only(selfBacktest(entries(60, i => [i, 3]), V));
    expect(report.scores.vitality).toEqual({ correlation: null, shareOfShufflesBeaten: null, pass: false });
  });

  // First noise data set of size n whose correlation falls in [lo, hi).
  function noiseWithCorrelation(n, lo, hi) {
    for (let seed = 1; seed < 5000; seed++) {
      const data = entries(n, noise(seed));
      const r = spearman(data.map(e => e.scores.focus), data.map(e => e.ratings.focus));
      if (r >= lo && r < hi) return data;
    }
    throw new Error('no such data set');
  }

  test('correlation of 0.2 is not enough without beating 95% of shuffles', () => {
    const { focus } = only(selfBacktest(noiseWithCorrelation(60, 0.2, 0.205), V)).scores;
    expect(focus.shareOfShufflesBeaten).toBeLessThan(0.95);
    expect(focus.pass).toBe(false);
  });

  test('a correlation just above 0.2 passes when it beats 95% of shuffles', () => {
    const focus = judgeScore(noiseWithCorrelation(150, 0.2, 0.205), 'focus');
    expect(focus.shareOfShufflesBeaten).toBeGreaterThanOrEqual(0.95);
    expect(focus.pass).toBe(true);
  });

  test('beating 95% of shuffles is not enough without a correlation of 0.2', () => {
    const focus = judgeScore(noiseWithCorrelation(400, 0.12, 0.19), 'focus');
    expect(focus.shareOfShufflesBeaten).toBeGreaterThanOrEqual(0.95);
    expect(focus.pass).toBe(false);
  });

  test('is deterministic', () => {
    const data = entries(60, noise(8));
    expect(selfBacktest(data, V)).toEqual(selfBacktest(data, V));
  });
});

test('only the first 60 blind entries are judged: later ones change nothing but the count', () => {
  const reversed = i => [i, 100 - i];
  const first = entries(60, signal, i => ({ hoursSlept: i % 2 ? 5 : 7, notableEvent: i % 3 === 0 }));
  const more = [...first, ...entries(200, reversed)];
  const before = only(selfBacktest(first, V));
  expect(before).toMatchObject({ judgedFrom: '2027-01-01', judgedTo: '2027-03-01', scores: { focus: { pass: true } } });
  expect(only(selfBacktest(more, V))).toEqual({ ...before, blindEntries: 260 });

  // A failed verdict cannot be rescued by later entries either.
  const failed = only(selfBacktest(entries(60, reversed), V));
  expect(failed.scores.focus.pass).toBe(false);
  expect(only(selfBacktest([...entries(60, reversed), ...entries(200, signal)], V)).scores).toEqual(failed.scores);
});

test('not-blind entries do not use up places among the first 60', () => {
  const blind = entries(60, signal);
  const mixed = blind.flatMap(e => [{ ...e, notBlind: true }, e]);
  expect(selfBacktest(mixed, V)).toEqual(selfBacktest(blind, V));
});

test('not-blind entries never reach the numbers', () => {
  const blind = entries(60, signal);
  const spoiled = entries(60, i => [i, 5 - Math.floor(i / 12)], () => ({ notBlind: true }));
  expect(selfBacktest([...blind, ...spoiled], V)).toEqual(selfBacktest(blind, V));
});

test('context cuts report n and correlation without changing the verdict', () => {
  // Signal on ordinary days; reversed on the 10 short nights and 10 notable days.
  const data = entries(60, i => (i < 40 ? signal(i) : [i, 60 - i]), i => ({
    hoursSlept: i >= 40 && i < 50 ? 5.9 : 6,
    notableEvent: i >= 50,
  }));
  const report = only(selfBacktest(data, V));
  const { sleptAtLeast6Hours, noNotableEvent } = report.contextCuts;
  const r = subset => spearman(subset.map(e => e.scores.focus), subset.map(e => e.ratings.focus));
  expect(sleptAtLeast6Hours.n).toBe(50);
  expect(noNotableEvent.n).toBe(50);
  expect(sleptAtLeast6Hours.correlations.focus).toBe(r(data.filter(e => e.hoursSlept >= 6)));
  expect(noNotableEvent.correlations.focus).toBe(r(data.filter(e => !e.notableEvent)));
  expect(report.scores.focus.correlation).toBe(r(data));
  expect(Object.keys(noNotableEvent.correlations)).toEqual(SCORE_KEYS);
});

test('an empty context cut has n = 0 and undefined correlations', () => {
  const report = only(selfBacktest(entries(60, signal, () => ({ notableEvent: true })), V));
  expect(report.contextCuts.noNotableEvent).toEqual({ n: 0, correlations: all(() => null) });
});

test('a new weights version restarts the count; the old one stays reportable', () => {
  const old = entries(60, signal, () => ({ weightsVersion: 'v1-old' }));
  const { versions } = selfBacktest([...old, ...entries(5, signal)], V);
  expect(versions).toHaveLength(2);
  expect(versions.find(v => v.current)).toEqual({
    weightsVersion: V, current: true, blindEntries: 5, status: 'collecting',
  });
  expect(versions.find(v => !v.current)).toMatchObject({
    weightsVersion: 'v1-old', status: 'complete', blindEntries: 60, scores: { focus: { pass: true } },
  });
});
