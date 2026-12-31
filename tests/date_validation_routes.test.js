// Bad dates / months must be rejected with 400 before the Python engine runs.
// Every engine call goes through child_process.execFile, which is mocked here,
// so these tests need no kerykeion install.
jest.mock('child_process', () => ({
  ...jest.requireActual('child_process'),
  execFile: jest.fn(),
}));

const { execFile } = require('child_process');
const { createTestApp, startTestServer } = require('./helpers/test_app');

const BIRTH = {
  name: 'Test', birthDate: '1991-12-29', birthTime: '13:30',
  latitude: 10.7755, longitude: 106.7021, timezone: 7,
};

const BAD_DATES = [
  ['impossible month and day', '2026-13-45'],
  ['February 30', '2026-02-30'],
  ['wrong format', '17/05/2026'],
  ['number', 20260517],
  ['array', ['2026-05-17']],
];
const BAD_MONTHS = [
  ['month 13', '2026-13'],
  ['month 00', '2026-00'],
  ['full date', '2026-05-17'],
  ['number', 202605],
];

// Fake engine: answers every execFile call with `payload` (for every date, when
// asked for several) and records the JSON written to the child's stdin.
function fakeEngine(payload) {
  const inputs = [];
  execFile.mockImplementation((bin, args, opts, cb) => ({
    stdin: {
      on: () => {},
      write: d => inputs.push(JSON.parse(d)),
      end: () => {
        const dates = args.includes('--json-days') ? inputs[inputs.length - 1].transitDates : [];
        const days = Object.fromEntries(dates.map(d => [d, payload]));
        setImmediate(() => cb(null, JSON.stringify({ ...payload, days }), ''));
      },
    },
  }));
  return inputs;
}

const FAKE_CHART = {
  natalPlanets: [
    { name: 'Ascendant', sign: 'Aries', house: 1, fullDegree: 5 },
    { name: 'Moon', sign: 'Gemini', house: 3, fullDegree: 75, sidereal_abs_pos: 75 },
  ],
  natalPlanetsTropical: [],
  transitPlanets: [],
  transitEvents: [],
};

let server;
beforeAll(async () => { server = await startTestServer(createTestApp()); });
afterAll(() => server.close());
beforeEach(() => {
  execFile.mockReset();
  execFile.mockImplementation(() => { throw new Error('engine must not be called'); });
});

function expectRejected(res, field) {
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(field);
  expect(execFile).not.toHaveBeenCalled();
}

describe('transitDate', () => {
  test.each([
    ['/api/career'], ['/api/panda/career'], ['/api/dasha'],
  ])('%s rejects bad transitDate', async route => {
    for (const [, bad] of BAD_DATES) {
      expectRejected(await server.post(route, { ...BIRTH, transitDate: bad }), /transitDate/);
    }
    expectRejected(await server.post(route, { ...BIRTH, transitDate: '2026-02-30T10:00:00Z' }), /transitDate/);
  });

  test('/api/market-signal rejects bad transitDate', async () => {
    for (const [, bad] of BAD_DATES) {
      expectRejected(await server.post('/api/market-signal', { transitDate: bad }), /transitDate/);
    }
  });

  test('/api/career still accepts an ISO timestamp, resolved to its UTC date', async () => {
    const inputs = fakeEngine(FAKE_CHART);
    const res = await server.post('/api/career', { ...BIRTH, transitDate: '2026-05-17T10:00:00Z' });
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2026-05-17');
    expect(inputs.map(i => i.transitDates)).toEqual([['2026-05-16', '2026-05-17', '2026-05-18']]);
  });

  test('/api/dasha still accepts an ISO timestamp, resolved to its UTC date', async () => {
    fakeEngine(FAKE_CHART);
    const res = await server.post('/api/dasha', { ...BIRTH, transitDate: '2026-05-17T23:30:00-05:00' });
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2026-05-18');
  });

  test('/api/market-signal still accepts an ISO timestamp, resolved to its UTC date', async () => {
    const marketSignal = require('../services/market-signal');
    const spy = jest.spyOn(marketSignal, 'computeMarketSignal')
      .mockImplementation(async dates => ({ investors: [], days: dates.map(date => ({ date })) }));
    try {
      const res = await server.post('/api/market-signal', { transitDate: '2026-05-17T10:00:00Z' });
      expect(res.status).toBe(200);
      expect(res.body.transitDate).toBe('2026-05-17');
      expect(spy).toHaveBeenCalledWith(['2026-05-17']);
    } finally {
      spy.mockRestore();
    }
  });

  test('omitted transitDate still defaults to today', async () => {
    fakeEngine(FAKE_CHART);
    const res = await server.post('/api/career', BIRTH);
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(new Date().toISOString().substring(0, 10));
  });
});

describe('weekStart', () => {
  test.each([['/api/investment-weekly', BIRTH], ['/api/market-signal-weekly', {}]])(
    '%s rejects bad weekStart', async (route, base) => {
      for (const [, bad] of BAD_DATES) {
        expectRejected(await server.post(route, { ...base, weekStart: bad }), /weekStart/);
      }
    },
  );
});

describe('month', () => {
  test.each([['/api/investment-monthly'], ['/api/mind-energy-monthly']])(
    '%s rejects bad month', async route => {
      for (const [, bad] of BAD_MONTHS) {
        expectRejected(await server.post(route, { ...BIRTH, month: bad }), /month/);
      }
    },
  );
});

describe('fromDate / toDate', () => {
  test('/api/dasha-range rejects bad fromDate or toDate', async () => {
    for (const [, bad] of BAD_DATES) {
      expectRejected(await server.post('/api/dasha-range', { ...BIRTH, fromDate: bad, toDate: '2026-12-31' }), /fromDate/);
      expectRejected(await server.post('/api/dasha-range', { ...BIRTH, fromDate: '2026-01-01', toDate: bad }), /toDate/);
    }
  });
});

describe('birthDate', () => {
  const ROUTES = [
    ['/api/career', {}],
    ['/api/investment-weekly', { weekStart: '2026-05-11' }],
    ['/api/investment-monthly', { month: '2026-05' }],
    ['/api/dasha', {}],
    ['/api/dasha-range', { fromDate: '2026-01-01', toDate: '2026-12-31' }],
    ['/api/yearly-summary', { year: 2026 }],
    ['/api/monthly-prediction', { year: 2026 }],
    ['/api/wealth-analysis', {}],
    ['/api/mind-energy-monthly', { month: '2026-05' }],
  ];
  test.each(ROUTES)('%s rejects bad birthDate', async (route, extra) => {
    for (const [, bad] of BAD_DATES) {
      expectRejected(await server.post(route, { ...BIRTH, ...extra, birthDate: bad }), /birthDate/);
    }
  });
});

describe('dob', () => {
  test('/api/essence-cycle rejects bad dob', async () => {
    for (const [, bad] of BAD_DATES) {
      const res = await server.post('/api/essence-cycle', { full_name: 'John Alan Doe', dob: bad, start_year: 2026 });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/dob/);
    }
  });
});

describe('favourites', () => {
  test('rejects an impossible transitDate', async () => {
    for (const bad of ['2026-13-45', '2026-02-30']) {
      const res = await server.post('/api/favourites', { userKey: 'date-test', transitDate: bad, description: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/transitDate/);
    }
  });
});
