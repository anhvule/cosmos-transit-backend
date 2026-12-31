const { isValidDate, isValidMonth, toDateString } = require('../services/dates');

describe('isValidDate', () => {
  test.each(['2026-05-17', '2024-02-29', '2000-02-29', '1991-12-31', '2026-01-01'])(
    'accepts %s', s => expect(isValidDate(s)).toBe(true),
  );

  test.each([
    ['impossible month and day', '2026-13-45'],
    ['February 30', '2026-02-30'],
    ['February 29 in a common year', '2026-02-29'],
    ['1900 is not a leap year', '1900-02-29'],
    ['April 31', '2026-04-31'],
    ['month 00', '2026-00-10'],
    ['day 00', '2026-05-00'],
    ['unpadded', '2026-5-17'],
    ['timestamp', '2026-05-17T10:00:00Z'],
    ['trailing space', '2026-05-17 '],
    ['empty', ''],
    ['number', 20260517],
    ['null', null],
    ['undefined', undefined],
    ['array', ['2026-05-17']],
    ['object', { date: '2026-05-17' }],
  ])('rejects %s', (_label, s) => expect(isValidDate(s)).toBe(false));
});

describe('isValidMonth', () => {
  test.each(['2026-01', '2026-12', '1999-06'])('accepts %s', s => expect(isValidMonth(s)).toBe(true));

  test.each([
    ['month 13', '2026-13'],
    ['month 00', '2026-00'],
    ['unpadded', '2026-1'],
    ['full date', '2026-01-01'],
    ['number', 202601],
    ['array', ['2026-01']],
    ['null', null],
  ])('rejects %s', (_label, s) => expect(isValidMonth(s)).toBe(false));
});

describe('toDateString', () => {
  test('a plain date passes through', () => {
    expect(toDateString('2026-05-17')).toBe('2026-05-17');
  });

  test('an ISO timestamp resolves to the same UTC date as new Date(x).toISOString()', () => {
    for (const s of ['2026-05-17T10:00:00Z', '2026-05-17T10:00:00.000Z', '2026-05-17T23:30:00-05:00', '2026-05-17T10:00']) {
      expect(toDateString(s)).toBe(new Date(s).toISOString().substring(0, 10));
    }
    expect(toDateString('2026-05-17T10:00:00Z')).toBe('2026-05-17');
  });

  test.each([
    ['impossible date', '2026-13-45'],
    ['February 30', '2026-02-30'],
    ['timestamp with an impossible date', '2026-02-30T10:00:00Z'],
    ['timestamp that does not parse', '2026-05-17Tnonsense'],
    ['non-ISO string', 'May 17, 2026'],
    ['number', 1779012000000],
    ['null', null],
  ])('rejects %s', (_label, s) => expect(toDateString(s)).toBeNull());
});
