const path = require('path');

// The bridge reads PYTHON_BIN at load time; use the venv that has kerykeion.
process.env.PYTHON_BIN = path.join(__dirname, '..', '.venv', 'bin', 'python');
process.env.ASTROLOGY_ENGINE = 'kerykeion';

const http = require('http');
const express = require('express');
const Database = require('better-sqlite3');
const { createPersonalRouter } = require('../routes/personal');
const { createJournalService, SCORE_KEYS } = require('../services/journal');
const { OwnerProfileError } = require('../services/owner-profile');
const { weightsVersion } = require('../services/scoring-version');

const PROFILE = {
  name: 'Fictional Person', birthDate: '1987-03-14', birthTime: '04:37',
  latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris', homeTimezone: 'Asia/Ho_Chi_Minh',
};
const NOW = new Date('2026-12-30T18:00:00Z'); // already 2026-12-31 at home (UTC+7)
const TODAY = '2026-12-31';

const RATINGS = { overthinking: 4, vitality: 2, focus: 3, irritability: 1, steadiness: 5 };
const ENTRY = { ratings: RATINGS, hoursSlept: 7.5, notableEvent: false };
const SCORES = { overthinking: 81, vitality: 82, focus: 83, irritability: 84, steadiness: 85 };

// ── Fakes ──

const fakeComputeMonth = (scores = SCORES) => jest.fn(async (_birth, month) => ({
  month,
  days: Array.from({ length: 31 }, (_, i) => ({
    date: `${month}-${String(i + 1).padStart(2, '0')}`,
    ...scores,
    drivers: [{ metric: 'focus', label: 'DRIVER-LABEL', delta: 9 }],
  })),
}));

const NATAL = [
  { name: 'Ascendant', sign: 'Aries', house: 1, fullDegree: 5 },
  { name: 'Moon', sign: 'Gemini', house: 3, fullDegree: 75 },
];
const fakeGetReport = () => jest.fn(async () => ({
  natalPlanets: NATAL,
  transitEvents: [
    { type: 'aspect', transitPlanet: 'Mars', natalPlanet: 'Venus', aspect: 'trine', orb: 0.2, impact: 'positive', description: 'Mars aspect Venus in 9th house : Exact', rulers: [] },
    { type: 'mc_aspect', transitPlanet: 'Sun', orb: 2, impact: 'neutral', description: 'Sun Aspecting Midheaven (MC) : Starts', rulers: [] },
    { type: 'transit_house', planet: 'Sun', impact: 'neutral', description: 'Sun Transits the 9th House', rulers: [] },
    { type: 'aspect', transitPlanet: 'Moon', natalPlanet: 'Sun', aspect: 'trine', orb: 1, impact: 'neutral', description: 'Moon aspect Sun in 9th house', rulers: [] },
  ],
}));
const fakeMarketSignal = () => jest.fn(async ([date]) => ({
  investors: [],
  days: [{ date, verdict: 'cautious', confidence: 'medium', summary: 'Risk elevated.', perInvestor: [{ gainScore: 1 }] }],
}));

// ── HTTP harness ──

const servers = [];
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(servers.splice(0).map(s => new Promise(resolve => s.close(resolve))));
});

async function setup(deps = {}) {
  const all = {
    now: () => NOW,
    loadProfile: () => PROFILE,
    journal: createJournalService(new Database(':memory:')),
    computeMonth: fakeComputeMonth(),
    getReport: fakeGetReport(),
    computeMarketSignal: fakeMarketSignal(),
    ...deps,
  };
  const app = express();
  app.set('trust proxy', 1); // the Host check must not follow X-Forwarded-Host
  app.use('/api/personal', createPersonalRouter(all));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);

  const send = (method, route, body, headers = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      hostname: '127.0.0.1', port: server.address().port, method, path: `/api/personal${route}`, agent: false,
      headers: { ...(data && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }), ...headers },
    }, res => {
      let buf = '';
      res.on('data', c => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, text: buf, body: JSON.parse(buf) }));
    });
    req.on('error', reject);
    req.end(data);
  });
  return {
    ...all,
    get: (route, headers) => send('GET', route, undefined, headers),
    post: (body, headers) => send('POST', '/journal', body, headers),
  };
}

function captureLogs() {
  const lines = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    jest.spyOn(console, level).mockImplementation((...args) => { lines.push(args.map(String).join(' ')); });
  }
  return lines;
}

// ── Tests ──

describe('Host check', () => {
  test.each(['localhost', 'localhost:3000', 'LOCALHOST:3000', '127.0.0.1:3000', '[::1]:3000'])('accepts %s', async host => {
    const { get } = await setup();
    expect((await get('/journal', { Host: host })).status).toBe(200);
  });

  test.each(['evil.example', 'localhost.evil.example', 'evil.example:3000', '127.0.0.1.evil.example', '192.168.1.5:3000', ' '])(
    'refuses %p', async host => {
      const { get } = await setup();
      expect((await get('/journal', { Host: host })).status).toBe(403);
    },
  );

  test('X-Forwarded-Host cannot talk its way in, nor spoil a local request', async () => {
    const { get } = await setup();
    expect((await get('/journal', { Host: 'evil.example', 'X-Forwarded-Host': 'localhost' })).status).toBe(403);
    expect((await get('/journal', { Host: 'localhost', 'X-Forwarded-Host': 'evil.example' })).status).toBe(200);
  });
});

describe('POST /journal', () => {
  test('saves today (home timezone) with the predicted scores and weights version', async () => {
    const { post, get, computeMonth } = await setup();
    const { status, body } = await post(ENTRY);
    expect(status).toBe(201);
    expect(body).toEqual({
      date: TODAY, ...ENTRY, notBlind: false, scores: SCORES, weightsVersion: weightsVersion(), createdAt: expect.any(String),
    });
    expect(computeMonth).toHaveBeenCalledWith(PROFILE, '2026-12');
    expect((await get('/journal')).body).toEqual([body]);
  });

  test('a second entry for a date is 409 and changes nothing', async () => {
    const { post, get } = await setup();
    const first = (await post(ENTRY)).body;
    expect((await post({ ...ENTRY, hoursSlept: 1 })).status).toBe(409);
    expect((await get('/journal')).body).toEqual([first]);
  });

  test('two simultaneous entries for a date: one is saved, one is 409', async () => {
    // Hold the engine until both requests are in it, so both reach the insert.
    let release;
    const bothIn = new Promise(resolve => { release = resolve; });
    const compute = fakeComputeMonth();
    const computeMonth = jest.fn(async (...args) => {
      if (computeMonth.mock.calls.length === 2) release();
      await bothIn;
      return compute(...args);
    });
    const { post, journal } = await setup({ computeMonth });
    const first = await Promise.all([post(ENTRY), post({ ...ENTRY, hoursSlept: 3 })]);
    const statuses = first.map(r => r.status);
    expect(computeMonth).toHaveBeenCalledTimes(2); // both got past the early check
    expect(statuses.sort()).toEqual([201, 409]);
    const saved = first.find(r => r.status === 201).body;
    expect(journal.list()).toEqual([saved]); // the later request replaced nothing
  });

  test('a late entry is refused once a later day has an entry, without showing scores', async () => {
    const computeMonth = fakeComputeMonth();
    const { post, get, journal } = await setup({ computeMonth });
    expect((await post({ ...ENTRY, date: '2026-12-30' })).status).toBe(201);
    const refused = await post({ ...ENTRY, date: '2026-12-29' });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: expect.stringMatching(/later day/) });
    expect(computeMonth).toHaveBeenCalledTimes(1); // refused before the engine ran
    expect((await get('/daily-brief?date=2026-12-29')).body).toMatchObject({ scores: null, scoresHidden: true });
    expect((await post(ENTRY)).status).toBe(201); // the next day is still open
    expect(journal.list().map(e => e.date)).toEqual(['2026-12-30', TODAY]);
  });

  test('a not-blind later entry also closes earlier days', async () => {
    const { post } = await setup();
    expect((await post({ ...ENTRY, notBlind: true })).status).toBe(201);
    expect((await post({ ...ENTRY, date: '2026-12-30' })).status).toBe(409);
  });

  test('repeating an older date says it exists, not that it is closed', async () => {
    const { post } = await setup();
    await post({ ...ENTRY, date: '2026-12-30' });
    await post(ENTRY);
    const again = await post({ ...ENTRY, date: '2026-12-30' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already exists/);
  });

  test('catching up oldest first works', async () => {
    const { post } = await setup();
    for (const date of ['2026-12-29', '2026-12-30', TODAY]) {
      expect((await post({ ...ENTRY, date })).status).toBe(201);
    }
  });

  test('a later entry saved while a late one is being scored still closes it', async () => {
    let release;
    const todaySaved = new Promise(resolve => { release = resolve; });
    const compute = fakeComputeMonth();
    const computeMonth = jest.fn(async (...args) => {
      if (computeMonth.mock.calls.length === 1) await todaySaved;
      return compute(...args);
    });
    const { post, journal } = await setup({ computeMonth });
    const late = post({ ...ENTRY, date: '2026-12-30' });
    while (computeMonth.mock.calls.length === 0) await new Promise(r => setTimeout(r, 5));
    expect((await post(ENTRY)).status).toBe(201);
    release();
    expect((await late).status).toBe(409);
    expect(journal.list().map(e => e.date)).toEqual([TODAY]);
  });

  test.each([
    ['1 day late, blind', { date: '2026-12-30' }, 201],
    ['2 days late, blind', { date: '2026-12-29' }, 201],
    ['3 days late', { date: '2026-12-28' }, 400],
    ['1 day late, not blind', { date: '2026-12-30', notBlind: true }, 400],
    ['same day, not blind', { notBlind: true }, 201],
    ['tomorrow', { date: '2027-01-01' }, 400],
  ])('%s -> %s', async (_label, extra, expected) => {
    const { post, journal } = await setup();
    expect((await post({ ...ENTRY, ...extra })).status).toBe(expected);
    expect(journal.list()).toHaveLength(expected === 201 ? 1 : 0);
  });

  test.each([
    ['impossible date', { date: '2026-02-30' }, /date/],
    ['timestamp date', { date: '2026-12-31T00:00:00Z' }, /date/],
    ['null date', { date: null }, /date/],
    ['no ratings', { ratings: undefined }, /ratings/],
    ['a missing rating', { ratings: { ...RATINGS, focus: undefined } }, /ratings/],
    ['a rating of 0', { ratings: { ...RATINGS, focus: 0 } }, /ratings/],
    ['a rating of 6', { ratings: { ...RATINGS, focus: 6 } }, /ratings/],
    ['a fractional rating', { ratings: { ...RATINGS, focus: 2.5 } }, /ratings/],
    ['a text rating', { ratings: { ...RATINGS, focus: '3' } }, /ratings/],
    ['no hoursSlept', { hoursSlept: undefined }, /hoursSlept/],
    ['negative hoursSlept', { hoursSlept: -1 }, /hoursSlept/],
    ['hoursSlept over 24', { hoursSlept: 24.5 }, /hoursSlept/],
    ['no notableEvent', { notableEvent: undefined }, /notableEvent/],
    ['a numeric notableEvent', { notableEvent: 1 }, /notableEvent/],
    ['a text notBlind', { notBlind: 'yes' }, /notBlind/],
    ['a misspelt notBlind', { notblind: true }, /Unknown field/],
  ])('400 for %s, without scoring', async (_label, extra, message) => {
    const { post, journal, computeMonth } = await setup();
    const { status, body } = await post({ ...ENTRY, ...extra });
    expect(status).toBe(400);
    expect(body.error).toMatch(message);
    expect(computeMonth).not.toHaveBeenCalled();
    expect(journal.list()).toEqual([]);
  });

  test('400 for a missing or malformed body', async () => {
    const { post } = await setup();
    expect((await post(undefined)).status).toBe(400);
    const malformed = await post('{"hoursSlept": SECRET');
    expect(malformed.status).toBe(400);
    expect(malformed.text).not.toContain('SECRET');
  });

  test.each([
    ['the engine fails', async () => { throw new Error('engine down'); }],
    ['the day is missing', async () => ({ days: [] })],
    ['a score is null', fakeComputeMonth({ ...SCORES, focus: null })],
  ])('saves nothing when %s', async (_label, computeMonth) => {
    captureLogs();
    const { post, journal } = await setup({ computeMonth });
    const { status, body } = await post(ENTRY);
    expect(status).toBe(500);
    expect(body.error).toMatch(/not saved/);
    expect(journal.list()).toEqual([]);
  });
});

test('GET /journal lists entries oldest first', async () => {
  const { post, get } = await setup();
  await post({ ...ENTRY, date: '2026-12-29' });
  await post(ENTRY);
  expect((await get('/journal')).body.map(e => e.date)).toEqual(['2026-12-29', TODAY]);
});

describe('GET /self-backtest', () => {
  test('counts blind entries only and shows no correlations while collecting', async () => {
    const { post, get } = await setup();
    await post({ ...ENTRY, date: '2026-12-30' });
    await post({ ...ENTRY, notBlind: true });
    const { status, body } = await get('/self-backtest');
    expect(status).toBe(200);
    expect(body.versions).toEqual([
      { weightsVersion: weightsVersion(), current: true, blindEntries: 1, status: 'collecting' },
    ]);
  });

  test('gives a verdict from 60 stored blind entries', async () => {
    const { get, journal } = await setup();
    for (let i = 0; i < 60; i++) {
      const level = i % 5;
      journal.save({
        date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
        ratings: Object.fromEntries(SCORE_KEYS.map(k => [k, level + 1])),
        hoursSlept: 7, notableEvent: false, notBlind: false,
      }, Object.fromEntries(SCORE_KEYS.map(k => [k, 40 + level])), weightsVersion());
    }
    const [version] = (await get('/self-backtest')).body.versions;
    expect(version).toMatchObject({ status: 'complete', blindEntries: 60 });
    expect(SCORE_KEYS.map(k => version.scores[k].pass)).toEqual([true, true, true, true, true]);
  });
});

describe('GET /daily-brief', () => {
  test('shows dasha, milestone events and market signal for today by default', async () => {
    const { get, getReport, computeMarketSignal } = await setup();
    const { status, body } = await get('/daily-brief');
    expect(status).toBe(200);
    expect(body.date).toBe(TODAY);
    for (const level of ['mahadasha', 'antardasha', 'pratyantardasha']) {
      expect(body.dasha[level]).toEqual({
        planet: expect.any(String), startDate: expect.any(String), endDate: expect.any(String),
      });
    }
    // The unqualified Moon aspect and the natal ruler lines are not milestones.
    expect(body.milestones).toEqual([
      { description: 'Mars aspect Venus in 9th house : Exact', impact: 'positive' },
      { description: 'Sun Aspecting Midheaven (MC) : Starts', impact: 'neutral' },
      { description: 'Sun Transits the 9th House', impact: 'neutral' },
    ]);
    expect(body.marketSignal).toEqual({ verdict: 'cautious', confidence: 'medium', summary: 'Risk elevated.' });
    expect(getReport.mock.calls.map(c => c[1])).toEqual(['2026-12-30', TODAY, '2027-01-01']);
    expect(computeMarketSignal).toHaveBeenCalledWith([TODAY]);
  });

  test('blind rule: before the entry is saved, nothing score-related leaks', async () => {
    const { get, post, computeMonth } = await setup();
    await post({ ...ENTRY, date: '2026-12-30' }); // another day's entry unlocks nothing
    computeMonth.mockClear();
    const { text, body } = await get(`/daily-brief?date=${TODAY}`);
    expect(body.scores).toBeNull();
    expect(body.scoresHidden).toBe(true);
    expect(Object.keys(body).sort()).toEqual(['dasha', 'date', 'marketSignal', 'milestones', 'scores', 'scoresHidden']);
    expect(computeMonth).not.toHaveBeenCalled();
    const { scores, scoresHidden, ...rest } = body;
    expect(JSON.stringify(rest)).not.toMatch(/score|driver|rating|weight/i);
    for (const key of SCORE_KEYS) expect(text).not.toContain(key);
  });

  test('once saved, the scores come from the stored entry, without drivers', async () => {
    const journal = createJournalService(new Database(':memory:'));
    await (await setup({ journal })).post(ENTRY);
    const retuned = fakeComputeMonth({ ...SCORES, focus: 1 });
    const { get } = await setup({ journal, computeMonth: retuned });
    const { text, body } = await get('/daily-brief');
    expect(body.scores).toEqual(SCORES);
    expect(body.scoresHidden).toBe(false);
    expect(text).not.toMatch(/driver/i);
    expect(retuned).not.toHaveBeenCalled();
  });

  test.each(['2026-02-30', '2026-13-01', 'today', ''])('400 for date=%p', async date => {
    const { get, getReport } = await setup();
    expect((await get(`/daily-brief?date=${date}`)).status).toBe(400);
    expect(getReport).not.toHaveBeenCalled();
  });
});

test('a missing profile is a clear 503', async () => {
  const { get, post } = await setup({ loadProfile: () => { throw new OwnerProfileError('Owner profile not found.'); } });
  for (const { status, body } of [await post(ENTRY), await get('/daily-brief')]) {
    expect(status).toBe(503);
    expect(body).toEqual({ error: 'Owner profile not found.' });
  }
});

test('nothing is logged on success, and failures log no private data', async () => {
  const lines = captureLogs();
  const ok = await setup();
  await ok.post(ENTRY);
  await ok.get('/daily-brief');
  await ok.get('/journal');
  await ok.post('{"hoursSlept": 7.5');
  expect(lines).toEqual([]);

  const leaky = async () => { throw new Error(`failed for ${JSON.stringify({ ...PROFILE, ...ENTRY })}`); };
  const failing = await setup({ computeMonth: leaky, getReport: leaky });
  const responses = [await failing.post(ENTRY), await failing.get('/daily-brief')];
  expect(responses.map(r => r.status)).toEqual([500, 500]);
  expect(lines).toHaveLength(2);
  for (const text of [...lines, ...responses.map(r => r.text)]) {
    expect(text).not.toMatch(/Fictional|1987|04:37|48\.8566|2\.3522|Paris|7\.5|failed for/);
  }
});

test('real engine: the brief hides scores, saving reveals the stored ones', async () => {
  const { get, post } = await setup({ computeMonth: undefined, getReport: undefined, computeMarketSignal: undefined });
  const [before, saved] = await Promise.all([get('/daily-brief?date=2026-12-30'), post(ENTRY)]);
  expect(before.status).toBe(200);
  expect(before.body).toMatchObject({ scores: null, scoresHidden: true });
  expect(before.body.dasha.pratyantardasha.planet).toEqual(expect.any(String));
  expect(before.body.milestones.length).toBeGreaterThan(0);
  expect(['favourable', 'cautious', 'normal']).toContain(before.body.marketSignal.verdict);

  expect(saved.status).toBe(201);
  for (const key of SCORE_KEYS) {
    expect(saved.body.scores[key]).toBeGreaterThanOrEqual(0);
    expect(saved.body.scores[key]).toBeLessThanOrEqual(100);
  }
  const after = await get('/daily-brief');
  expect(after.body).toMatchObject({ date: TODAY, scores: saved.body.scores, scoresHidden: false });
}, 180000);
