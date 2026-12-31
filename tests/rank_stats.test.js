const { averageRanks, spearman, seededRandom, shareOfShufflesBeaten } = require('../services/rank-stats');

describe('averageRanks', () => {
  test.each([
    [[30, 10, 20], [3, 1, 2]],
    [[10, 20, 20, 20, 5], [2, 4, 4, 4, 1]], // ranks 3, 4, 5 averaged
    [[7, 7], [1.5, 1.5]],
    [[], []],
  ])('%j -> %j', (values, ranks) => expect(averageRanks(values)).toEqual(ranks));
});

describe('spearman', () => {
  test('hand-checked, no ties: 1 - 6*4 / (5*24) = 0.8', () => {
    expect(spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])).toBeCloseTo(0.8, 12);
  });

  test('hand-checked, with ties: 4.5 / sqrt(4.5 * 5)', () => {
    expect(spearman([1, 2, 2, 3], [1, 2, 3, 4])).toBeCloseTo(4.5 / Math.sqrt(22.5), 12);
  });

  test('uses ranks, not values', () => {
    expect(spearman([1, 2, 3, 4], [1, 10, 100, 1000])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [9, 7, 5, -80])).toBeCloseTo(-1, 12);
  });

  test('is undefined (null) for a constant or empty series', () => {
    expect(spearman([3, 3, 3], [1, 2, 3])).toBeNull();
    expect(spearman([1, 2, 3], [3, 3, 3])).toBeNull();
    expect(spearman([], [])).toBeNull();
  });

  test('rejects series of different lengths', () => {
    expect(() => spearman([1, 2], [1])).toThrow(/same length/);
  });
});

describe('shareOfShufflesBeaten', () => {
  const opts = { shuffles: 10000, seed: 1 };

  test('n = 3 in perfect order beats the other 5 of 6 orderings, not itself', () => {
    expect(shareOfShufflesBeaten([1, 2, 3], [1, 2, 3], opts)).toBeCloseTo(5 / 6, 1);
  });

  test('the worst ordering beats nothing', () => {
    expect(shareOfShufflesBeaten([1, 2, 3], [3, 2, 1], opts)).toBe(0);
  });

  test('is deterministic for a seed', () => {
    const xs = [5, 3, 8, 1, 9, 2, 7];
    const ys = [4, 4, 5, 1, 3, 2, 5];
    expect(shareOfShufflesBeaten(xs, ys, opts)).toBe(shareOfShufflesBeaten(xs, ys, opts));
    expect(shareOfShufflesBeaten(xs, ys, opts)).not.toBe(shareOfShufflesBeaten(xs, ys, { ...opts, seed: 2 }));
  });

  test('is undefined (null) for a constant series, and leaves its input alone', () => {
    expect(shareOfShufflesBeaten([1, 1], [1, 2], opts)).toBeNull();
    const ys = [3, 1, 2];
    shareOfShufflesBeaten([1, 2, 3], ys, opts);
    expect(ys).toEqual([3, 1, 2]);
  });
});

test('seededRandom stays in [0, 1) with a mean near one half', () => {
  const random = seededRandom(42);
  const draws = Array.from({ length: 10000 }, random);
  expect(Math.min(...draws)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...draws)).toBeLessThan(1);
  expect(draws.reduce((s, x) => s + x, 0) / draws.length).toBeCloseTo(0.5, 1);
});
