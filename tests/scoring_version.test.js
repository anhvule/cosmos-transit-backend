const { canonicalJson, weightsVersion, SCORING_VERSION } = require('../services/scoring-version');
const { WEIGHTS, BASE } = require('../services/mind-energy');

test('canonicalJson ignores key order at every level but keeps array order', () => {
  expect(canonicalJson({ b: { d: 1, c: [2, 1] }, a: null })).toBe('{"a":null,"b":{"c":[2,1],"d":1}}');
  expect(canonicalJson({ a: null, b: { c: [2, 1], d: 1 } })).toBe(canonicalJson({ b: { d: 1, c: [2, 1] }, a: null }));
});

describe('weightsVersion', () => {
  const current = weightsVersion();

  test('is stable and shows the scoring version', () => {
    expect(current).toMatch(new RegExp(`^v${SCORING_VERSION}-[0-9a-f]{12}$`));
    expect(weightsVersion({ weights: JSON.parse(JSON.stringify(WEIGHTS)) })).toBe(current);
  });

  test('changes with a nested weight, the base, or the scoring version', () => {
    const tuned = JSON.parse(JSON.stringify(WEIGHTS));
    tuned.focus.mercuryHouse[1] += 1;
    const versions = [
      current,
      weightsVersion({ weights: tuned }),
      weightsVersion({ base: BASE + 1 }),
      weightsVersion({ scoringVersion: SCORING_VERSION + 1 }),
    ];
    expect(new Set(versions).size).toBe(4);
  });
});
